import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import {
  getFreePort,
  REPO_ROOT,
  startEphemeralPostgres,
  startMockR2Server,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from './lib/testInfra.mjs';

const WORKER_SECRET = 'dist-e2e-secret';

/**
 * Spawns a worker child process in `control` or `executor` role and waits until `/health` returns 200.
 *
 * @param {{
 *   role: 'control' | 'executor';
 *   instanceId: string;
 *   port: number;
 *   env: Record<string, string | undefined>;
 * }} opts
 */
async function spawnWorkerProcess(opts) {
  const proc = spawn(process.execPath, [path.join(REPO_ROOT, 'worker', 'server.mjs')], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      ...opts.env,
      PORT: String(opts.port),
      HOST: '127.0.0.1',
      QAFORGE_ROLE: opts.role,
      QAFORGE_INSTANCE_ID: opts.instanceId,
      QAFORGE_FF_DISTRIBUTED: 'true',
      QAFORGE_WORKER_SECRET: WORKER_SECRET,
      QAFORGE_ALLOW_PRIVATE_TARGETS: 'true',
      QAFORGE_RATE_LIMIT_PER_MIN: '2000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  proc.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
  });

  const baseUrl = `http://127.0.0.1:${opts.port}`;
  const start = Date.now();
  while (Date.now() - start < 15_000) {
    if (proc.exitCode !== null) {
      throw new Error(`${opts.instanceId} exited early (${proc.exitCode}): ${stderrBuf}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) {
        return { proc, baseUrl };
      }
    } catch {
      // Wait for listen()
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill('SIGKILL');
  throw new Error(`Timed out waiting for ${opts.instanceId} on ${baseUrl}: ${stderrBuf}`);
}

/**
 * Polls `GET /jobs/:id` until status is in `targetStatuses`.
 *
 * @param {string} baseUrl
 * @param {string} jobId
 * @param {string[]} targetStatuses
 * @param {number} [timeoutMs]
 */
async function waitForJobStatus(baseUrl, jobId, targetStatuses, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${baseUrl}/jobs/${encodeURIComponent(jobId)}`, {
      headers: { Authorization: `Bearer ${WORKER_SECRET}` },
    });
    if (res.ok) {
      const job = await res.json();
      if (targetStatuses.includes(job.status)) {
        return job;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Job ${jobId} did not reach [${targetStatuses.join(',')}] within ${timeoutMs}ms`);
}

/**
 * Parses an SSE stream with optional `Last-Event-ID`, stopping cleanly on EOF or when `stopAfterCount` events arrive.
 *
 * @param {string} url
 * @param {{ lastEventId?: number; stopAfterCount?: number; timeoutMs?: number }} [opts]
 */
async function readSseStream(
  url,
  { lastEventId = 0, stopAfterCount = Infinity, timeoutMs = 30_000 } = {}
) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  /** @type {Array<{ id: number; event: string; data: any }>} */
  const events = [];

  try {
    /** @type {Record<string, string>} */
    const headers = { Authorization: `Bearer ${WORKER_SECRET}` };
    if (lastEventId > 0) {
      headers['Last-Event-ID'] = String(lastEventId);
    }
    const res = await fetch(url, { headers, signal: ac.signal });
    if (!res.ok || !res.body) {
      throw new Error(`SSE ${url} returned HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx >= 0) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        sepIdx = buffer.indexOf('\n\n');

        let id = 0;
        let eventName = 'message';
        let dataStr = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith(':')) continue;
          if (line.startsWith('id:')) id = Number(line.slice(3).trim());
          else if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
        }
        if (id > 0 && dataStr) {
          events.push({ id, event: eventName, data: JSON.parse(dataStr) });
          if (events.length >= stopAfterCount) {
            ac.abort();
            return events;
          }
        }
      }
    }
  } catch (err) {
    if (!ac.signal.aborted) {
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }
  return events;
}

async function main() {
  const pgCluster = await startEphemeralPostgres();
  const mockR2 = await startMockR2Server();

  const targetServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const delayMs = Number(url.searchParams.get('delay') || 0);
    const respond = () => {
      if (url.pathname === '/slow-cancel') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(
          `<!doctype html><html><head><title>Slow Target</title></head><body><h1>Slow Cancel Page</h1></body></html>`
        );
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        `<!doctype html><html lang="en"><head><title>QAForge Dist Target</title></head><body><main><h1>Healthy App</h1><button type="button">OK</button></main></body></html>`
      );
    };
    if (delayMs > 0) {
      setTimeout(respond, delayMs);
    } else {
      respond();
    }
  });
  await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  const tAddr = targetServer.address();
  const targetPort = typeof tAddr === 'object' && tAddr ? tAddr.port : 0;

  const baseEnv = {
    DATABASE_URL: pgCluster.connectionString,
    QAFORGE_REAPER_INTERVAL_MS: '1000',
    QAFORGE_LEASE_MS: '5000',
    QAFORGE_HEARTBEAT_INTERVAL_MS: '1000',
    ...mockR2.envVars,
  };

  /** @type {Array<{ proc: import('node:child_process').ChildProcess; baseUrl: string }>} */
  const children = [];

  try {
    /** @type {Set<number>} */
    const reserved = new Set();
    const allocDistinctPort = async () => {
      for (let attempt = 0; attempt < 16; attempt += 1) {
        const p = await getFreePort();
        if (!reserved.has(p)) {
          reserved.add(p);
          return p;
        }
      }
      throw new Error('Failed to allocate distinct port');
    };

    const c1Port = await allocDistinctPort();
    const c2Port = await allocDistinctPort();
    const e1Port = await allocDistinctPort();
    const e2Port = await allocDistinctPort();
    const e3Port = await allocDistinctPort();

    const control1 = await spawnWorkerProcess({
      role: 'control',
      instanceId: 'control-1',
      port: c1Port,
      env: baseEnv,
    });
    const control2 = await spawnWorkerProcess({
      role: 'control',
      instanceId: 'control-2',
      port: c2Port,
      env: baseEnv,
    });
    const exec1 = await spawnWorkerProcess({
      role: 'executor',
      instanceId: 'executor-1',
      port: e1Port,
      env: baseEnv,
    });
    const exec2 = await spawnWorkerProcess({
      role: 'executor',
      instanceId: 'executor-2',
      port: e2Port,
      env: baseEnv,
    });
    const exec3 = await spawnWorkerProcess({
      role: 'executor',
      instanceId: 'executor-3',
      port: e3Port,
      env: baseEnv,
    });
    children.push(control1, control2, exec1, exec2, exec3);

    // 1. 3 executors + 50 concurrent jobs -> zero duplicates, zero orphan R2 objects
    const enqueuePromises = Array.from({ length: 50 }, (_, idx) => {
      const pod = idx % 2 === 0 ? control1.baseUrl : control2.baseUrl;
      return fetch(`${pod}/api/jobs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${WORKER_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          orgId: TEST_ORG_ID,
          project: {
            id: TEST_PROJECT_ID,
            orgId: TEST_ORG_ID,
            name: `Dist Batch ${idx}`,
            baseUrl: `http://127.0.0.1:${targetPort}/`,
            allowedDomains: ['127.0.0.1'],
            destructiveActionsBlocked: true,
            createdAt: new Date().toISOString(),
          },
          options: {
            maxPages: 1,
            maxActionsPerPage: 0,
            captureScreenshots: false,
            recordVideo: idx < 6, // Record real WebM R2 multipart uploads for initial batch
          },
        }),
      }).then((r) => r.json());
    });

    const created50 = await Promise.all(enqueuePromises);
    const batchIds = created50.map((j) => j.jobId);
    if (new Set(batchIds).size !== 50) {
      throw new Error(`Expected 50 distinct job IDs, got ${new Set(batchIds).size}`);
    }

    const finished50 = await Promise.all(
      batchIds.map((id) =>
        waitForJobStatus(control1.baseUrl, id, ['succeeded', 'failed', 'dead'], 90_000)
      )
    );
    const nonSucceeded = finished50.filter((j) => j.status !== 'succeeded');
    if (nonSucceeded.length > 0) {
      throw new Error(
        `Expected all 50 batch jobs to succeed, failures=${JSON.stringify(nonSucceeded.slice(0, 3))}`
      );
    }

    // Verify zero duplicate runs & zero orphan R2 objects (every R2 key has an artifacts row)
    const dupCheck = await pgCluster.pool.query(
      `SELECT id, COUNT(*) FROM audit_jobs WHERE id = ANY($1::uuid[]) GROUP BY id HAVING COUNT(*) > 1`,
      [batchIds]
    );
    if (dupCheck.rowCount !== 0) {
      throw new Error(`Found duplicate job rows in audit_jobs`);
    }

    const artRows = await pgCluster.pool.query(
      `SELECT r2_key FROM artifacts WHERE job_id = ANY($1::uuid[])`,
      [batchIds]
    );
    const dbKeys = new Set(artRows.rows.map((r) => r.r2_key));
    const listRes = await fetch(`${mockR2.endpointUrl}/${mockR2.bucket}?list-type=2&prefix=runs/`);
    const { keys: r2Keys } = await listRes.json();
    for (const r2Key of r2Keys) {
      if (!dbKeys.has(r2Key)) {
        throw new Error(`Orphan R2 object detected without matching artifacts row: ${r2Key}`);
      }
    }
    if (artRows.rows.length < 6) {
      throw new Error(
        `Expected >= 6 R2 artifact rows from video batch, got ${artRows.rows.length} (${dbKeys.size} unique R2 objects)`
      );
    }

    // Check Prometheus queue depth metric on control & executor
    const metricsRes = await fetch(`${control1.baseUrl}/metrics`).then((r) => r.text());
    if (!metricsRes.includes('qaforge_jobs_queued')) {
      throw new Error(`Expected qaforge_jobs_queued in /metrics output`);
    }

    // 2. SIGKILL mid-job -> reclaimed cleanly and completed within 45s
    const killJobRes = await fetch(`${control1.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${WORKER_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orgId: TEST_ORG_ID,
        project: {
          id: TEST_PROJECT_ID,
          orgId: TEST_ORG_ID,
          name: 'SIGKILL Target',
          baseUrl: `http://127.0.0.1:${targetPort}/?delay=3500`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
        },
        options: {
          maxPages: 1,
          maxActionsPerPage: 0,
          captureScreenshots: false,
          recordVideo: false,
        },
      }),
    }).then((r) => r.json());

    const activeSnapshot = await waitForJobStatus(
      control1.baseUrl,
      killJobRes.jobId,
      ['claimed', 'running'],
      15_000
    );
    const victimProc = [exec1, exec2, exec3].find((e) =>
      activeSnapshot.leaseOwner?.startsWith(e.proc ? activeSnapshot.leaseOwner : '')
    );
    const victimEntry = [
      { id: 'executor-1', p: exec1.proc },
      { id: 'executor-2', p: exec2.proc },
      { id: 'executor-3', p: exec3.proc },
    ].find((x) => x.id === activeSnapshot.leaseOwner);
    if (!victimEntry) {
      throw new Error(
        `Unable to identify executor process matching leaseOwner=${activeSnapshot.leaseOwner}`
      );
    }
    void victimProc;
    const reclaimStart = Date.now();
    victimEntry.p.kill('SIGKILL');

    const reclaimedDone = await waitForJobStatus(
      control2.baseUrl,
      killJobRes.jobId,
      ['succeeded'],
      45_000
    );
    const reclaimMs = Date.now() - reclaimStart;
    if (reclaimedDone.attempt < 1) {
      throw new Error(
        `Expected reclaimed SIGKILL job to increment attempt >= 1, got ${reclaimedDone.attempt}`
      );
    }
    if (reclaimMs > 45_000) {
      throw new Error(`Reclaim took ${reclaimMs}ms (> 45s SLA)`);
    }

    // 3. Cross-pod cancel: request cancel on control pod A while executing -> cancelled within 7s
    const cancelJobRes = await fetch(`${control1.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${WORKER_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orgId: TEST_ORG_ID,
        project: {
          id: TEST_PROJECT_ID,
          orgId: TEST_ORG_ID,
          name: 'Cross-Pod Cancel Target',
          baseUrl: `http://127.0.0.1:${targetPort}/slow-cancel?delay=10000`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
        },
        options: {
          maxPages: 1,
          maxActionsPerPage: 0,
          captureScreenshots: false,
          recordVideo: false,
        },
      }),
    }).then((r) => r.json());

    await waitForJobStatus(control2.baseUrl, cancelJobRes.jobId, ['claimed', 'running'], 15_000);
    const cancelStart = Date.now();
    const cancelHttp = await fetch(`${control1.baseUrl}/api/jobs/${cancelJobRes.jobId}/cancel`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${WORKER_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    if (cancelHttp.status !== 202) {
      throw new Error(`Expected cancel HTTP 202, got ${cancelHttp.status}`);
    }
    const cancelledJob = await waitForJobStatus(
      control2.baseUrl,
      cancelJobRes.jobId,
      ['cancelled'],
      7_000
    );
    const cancelMs = Date.now() - cancelStart;
    if (cancelledJob.status !== 'cancelled' || cancelMs > 7_000) {
      throw new Error(
        `Expected cancelled within 7s, got status=${cancelledJob.status} in ${cancelMs}ms`
      );
    }

    // 4. SSE Last-Event-ID reconnect across control pod 1 -> control pod 2
    const sseJobRes = await fetch(`${control1.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${WORKER_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orgId: TEST_ORG_ID,
        project: {
          id: TEST_PROJECT_ID,
          orgId: TEST_ORG_ID,
          name: 'SSE Replay Target',
          baseUrl: `http://127.0.0.1:${targetPort}/?delay=1500`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
        },
        options: {
          maxPages: 1,
          maxActionsPerPage: 0,
          captureScreenshots: false,
          recordVideo: false,
        },
      }),
    }).then((r) => r.json());

    const part1 = await readSseStream(`${control1.baseUrl}/api/jobs/${sseJobRes.jobId}/events`, {
      stopAfterCount: 1,
    });
    if (part1.length !== 1) {
      throw new Error(`Expected initial SSE event from control-1`);
    }
    const lastSeenId = part1[0].id;
    // Wait until job completes while client is disconnected
    await waitForJobStatus(control2.baseUrl, sseJobRes.jobId, ['succeeded'], 30_000);

    const part2 = await readSseStream(`${control2.baseUrl}/api/jobs/${sseJobRes.jobId}/events`, {
      lastEventId: lastSeenId,
    });
    const combined = [...part1, ...part2];
    const allDbEvents = await pgCluster.pool.query(
      `SELECT seq FROM job_events WHERE job_id = $1::uuid ORDER BY seq ASC`,
      [sseJobRes.jobId]
    );
    const expectedSeqs = allDbEvents.rows.map((r) => Number(r.seq));
    const receivedSeqs = combined.map((e) => e.id);
    if (JSON.stringify(receivedSeqs) !== JSON.stringify(expectedSeqs)) {
      throw new Error(
        `SSE replay mismatch across pods: expected ${JSON.stringify(expectedSeqs)}, got ${JSON.stringify(receivedSeqs)}`
      );
    }

    console.log(
      `[PASS] Distributed Multi-Replica E2E verified (2 control + 3 executor pods: 50/50 zero-duplicate jobs, ${dbKeys.size} R2 artifacts with 0 orphans, SIGKILL reclaim in ${reclaimMs}ms, cross-pod cancel in ${cancelMs}ms, SSE Last-Event-ID cross-pod replay ${receivedSeqs.length}/${expectedSeqs.length} events)`
    );
  } finally {
    for (const c of children) {
      if (c.proc.exitCode === null) {
        c.proc.kill('SIGTERM');
      }
    }
    await new Promise((r) => setTimeout(r, 400));
    for (const c of children) {
      if (c.proc.exitCode === null) {
        c.proc.kill('SIGKILL');
      }
    }
    targetServer.close();
    await mockR2.stop();
    await pgCluster.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
