import { TERMINAL_JOB_STATUSES } from '../broker/postgresBroker.mjs';

/**
 * Parses `Last-Event-ID` header (or `?afterSeq=` query parameter) into a monotonic sequence cursor.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {URL} reqUrl
 * @returns {number}
 */
export function parseLastEventId(req, reqUrl) {
  const rawHeader = req.headers['last-event-id'];
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const queryVal = reqUrl.searchParams.get('afterSeq');
  const candidate = headerVal ?? queryVal ?? '0';
  const parsed = Number.parseInt(String(candidate), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Serves `GET /api/jobs/:id/events` via Server-Sent Events (SSE) with `Last-Event-ID` replay
 * from durable `job_events`, followed by real-time tailing (`LISTEN/NOTIFY` or Redis Pub/Sub).
 * Guarantees strictly monotonic `seq` IDs with zero duplicates across control pod reconnects.
 *
 * @param {{
 *   req: import('node:http').IncomingMessage;
 *   res: import('node:http').ServerResponse;
 *   reqUrl: URL;
 *   jobId: string;
 *   broker: import('../broker/index.mjs').Broker;
 *   heartbeatMs?: number;
 * }} params
 */
export async function streamJobEventsSse({
  req,
  res,
  reqUrl,
  jobId,
  broker,
  heartbeatMs = 15_000,
}) {
  const job = await broker.getJob(jobId);
  if (!job) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Job not found' }));
    return;
  }

  let cursor = parseLastEventId(req, reqUrl);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  let closed = false;
  /** @type {(() => Promise<void>) | null} */
  let unsubscribe = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let keepAliveTimer = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    if (unsubscribe) {
      void unsubscribe().catch(() => {});
      unsubscribe = null;
    }
    if (!res.writableEnded) {
      res.end();
    }
  };

  req.on('close', cleanup);

  /** @param {import('../broker/index.mjs').PersistedJobEvent} evt */
  const writeSseEvent = (evt) => {
    if (closed || res.writableEnded || evt.seq <= cursor) return;
    cursor = evt.seq;
    const payload = JSON.stringify({
      jobId: evt.jobId,
      seq: evt.seq,
      ts: evt.ts,
      level: evt.level,
      type: evt.type,
      ...evt.data,
    });
    res.write(`id: ${evt.seq}\nevent: ${evt.type}\ndata: ${payload}\n\n`);
    if (evt.type === 'result' || evt.type === 'error' || evt.type === 'cancelled') {
      cleanup();
    }
  };

  // Subscribe BEFORE final catch-up query so no event between replay & listen can slip through
  unsubscribe = await broker.subscribeEvents(jobId, writeSseEvent, cursor);

  const backlog = await broker.listEventsAfter(jobId, cursor);
  for (const evt of backlog) {
    writeSseEvent(evt);
  }

  const latestJob = await broker.getJob(jobId);
  if (latestJob && TERMINAL_JOB_STATUSES.has(latestJob.status)) {
    // Emit any remaining backlog events up to current moment then terminate cleanly
    const tail = await broker.listEventsAfter(jobId, cursor);
    for (const evt of tail) {
      writeSseEvent(evt);
    }
    cleanup();
    return;
  }

  keepAliveTimer = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, heartbeatMs);
  keepAliveTimer.unref?.();
}

/**
 * Legacy v1 NDJSON stream adapter (`GET /jobs/:id/stream`) backed by durable `job_events`.
 *
 * @param {{
 *   req: import('node:http').IncomingMessage;
 *   res: import('node:http').ServerResponse;
 *   jobId: string;
 *   broker: import('../broker/index.mjs').Broker;
 * }} params
 */
export async function streamJobEventsNdjson({ req, res, jobId, broker }) {
  const job = await broker.getJob(jobId);
  if (!job) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Job not found' }));
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');

  let cursor = 0;
  let closed = false;
  /** @type {(() => Promise<void>) | null} */
  let unsubscribe = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribe) {
      void unsubscribe().catch(() => {});
      unsubscribe = null;
    }
    if (!res.writableEnded) {
      res.end();
    }
  };

  req.on('close', cleanup);

  /** @param {import('../broker/index.mjs').PersistedJobEvent} evt */
  const writeNdjson = (evt) => {
    if (closed || res.writableEnded || evt.seq <= cursor) return;
    cursor = evt.seq;
    const record =
      evt.type === 'log'
        ? { type: 'log', seq: evt.seq, line: evt.data.line ?? '' }
        : evt.type === 'result'
          ? { type: 'result', seq: evt.seq, run: evt.data.run }
          : { type: 'error', seq: evt.seq, error: evt.data.error ?? 'Audit job failed' };
    res.write(`${JSON.stringify(record)}\n`);
    if (evt.type === 'result' || evt.type === 'error' || evt.type === 'cancelled') {
      cleanup();
    }
  };

  unsubscribe = await broker.subscribeEvents(jobId, writeNdjson, cursor);
  const backlog = await broker.listEventsAfter(jobId, cursor);
  for (const evt of backlog) {
    writeNdjson(evt);
  }

  const latest = await broker.getJob(jobId);
  if (latest && TERMINAL_JOB_STATUSES.has(latest.status) && !closed) {
    if (latest.status === 'succeeded' && latest.run && cursor === 0) {
      res.write(`${JSON.stringify({ type: 'result', run: latest.run })}\n`);
    } else if (
      (latest.status === 'failed' || latest.status === 'dead' || latest.status === 'cancelled') &&
      cursor === 0
    ) {
      res.write(`${JSON.stringify({ type: 'error', error: latest.error || latest.status })}\n`);
    }
    cleanup();
  }
}
