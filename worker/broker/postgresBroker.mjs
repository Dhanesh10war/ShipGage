import pg from 'pg';
import { resolveOrCreateTraceId } from '../telemetry/observability.mjs';
import { canTransitionJobStatus, TERMINAL_STATES } from './stateMachine.mjs';

const { Pool, Client } = pg;

const REAPER_ADVISORY_LOCK_KEY = 84291041;
const TERMINAL_JOB_STATUSES = new Set([...TERMINAL_STATES, 'COMPLETED', 'FAILED', 'TIMED_OUT']);

/**
 * Default standalone secrets scrubber mirroring `src/engine/urlSecurity.ts` `scrubSecrets`
 * when no custom `scrubFn` is injected.
 *
 * @param {any} value
 * @param {number} [depth]
 * @returns {any}
 */
export function fallbackScrubSecrets(value, depth = 0) {
  if (depth > 16 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 [redacted]')
      .replace(
        /\b(Authorization|Proxy-Authorization|Cookie|Set-Cookie|X-API-Key|X-Auth-Token|X-QAForge-Secret)\s*:\s*[^\r\n;]+/gi,
        '$1: [redacted]'
      )
      .replace(
        /([?&][A-Za-z0-9_.-]*(?:token|key|secret|session|auth|code|sig)[A-Za-z0-9_.-]*=)[^&#\s"']+/gi,
        '$1[redacted]'
      );
  }
  if (Array.isArray(value)) {
    return value.map((item) => fallbackScrubSecrets(item, depth + 1));
  }
  if (typeof value === 'object') {
    /** @type {Record<string, any>} */
    const out = {};
    const sensitiveKeyRe =
      /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-qaforge-secret|password|pass|pwd|otp|totp|totp[_-]?seed|secret|token|access[_-]?token|refresh[_-]?token|session|session[_-]?id|credentials|storage[_-]?state|encrypted[_-]?storage[_-]?state|private[_-]?key|api[_-]?key|kms[_-]?wrapped[_-]?dek|worker[_-]?secret)$/i;
    for (const [k, v] of Object.entries(value)) {
      if (sensitiveKeyRe.test(k)) {
        out[k] = '[redacted]';
      } else {
        out[k] = fallbackScrubSecrets(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Identifies transient Postgres connection/pool errors that warrant jittered backoff instead of crashing.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
export function isTransientPgError(err) {
  if (!err || typeof err !== 'object') return false;
  const code = /** @type {{ code?: string; message?: string }} */ (err).code || '';
  const msg = String(/** @type {{ message?: string }} */ (err).message || '').toLowerCase();
  return (
    code === '53300' || // too_many_connections
    code === '57P03' || // cannot_connect_now
    code === '08001' ||
    code === '08006' ||
    msg.includes('too many clients') ||
    msg.includes('connection terminated') ||
    msg.includes('timeout exceeded when trying to connect') ||
    msg.includes('econnrefused')
  );
}

/**
 * Strips encrypted credential blobs from project snapshots persisted into `audit_jobs` so
 * worker secrets never sit duplicated on job payload columns or log snapshots.
 *
 * @param {Record<string, any>} project
 */
function sanitizeProjectSnapshot(project) {
  if (!project || typeof project !== 'object') return {};
  const { encryptedStorageState: _enc, autoLogin: _auto, ...rest } = project;
  return rest;
}

/** @param {Record<string, any>} row */
function mapJobRow(row) {
  return {
    id: String(row.id),
    orgId: String(row.org_id),
    projectId: String(row.project_id),
    status: String(row.status),
    attempt: Number(row.attempt ?? 0),
    maxAttempts: Number(row.max_attempts ?? 3),
    leaseOwner: row.lease_owner ? String(row.lease_owner) : null,
    leaseVersion: Number(row.lease_version ?? 0),
    leaseExpiresAt: row.lease_expires_at ? new Date(row.lease_expires_at).toISOString() : null,
    cancelRequestedAt: row.cancel_requested_at
      ? new Date(row.cancel_requested_at).toISOString()
      : null,
    traceId: row.trace_id ? String(row.trace_id) : null,
    queueWaitMs:
      row.queue_wait_ms !== null && row.queue_wait_ms !== undefined
        ? Number(row.queue_wait_ms)
        : null,
    coldStartMs:
      row.cold_start_ms !== null && row.cold_start_ms !== undefined
        ? Number(row.cold_start_ms)
        : null,
    executionMs:
      row.execution_ms !== null && row.execution_ms !== undefined ? Number(row.execution_ms) : null,
    run: row.result_summary ?? null,
    error: row.error_message ? String(row.error_message) : null,
    createdAt: new Date(row.created_at).toISOString(),
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
  };
}

/**
 * Derives node-postgres TLS configuration from `sslmode` URL query parameter or `PGSSLMODE`.
 *
 * @param {string | undefined} connectionString
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean | { rejectUnauthorized: boolean } | undefined}
 */
function resolvePgSslOption(connectionString, env = process.env) {
  let mode = (env.PGSSLMODE || '').trim().toLowerCase();
  if (!mode && connectionString) {
    try {
      const parsed = new URL(connectionString);
      mode = (parsed.searchParams.get('sslmode') || '').trim().toLowerCase();
    } catch {
      // ignore unparseable URI here; pg will handle connection string validation
    }
  }
  if (!mode || mode === 'disable') return undefined;
  if (mode === 'require' || mode === 'verify-ca' || mode === 'verify-full') {
    return { rejectUnauthorized: true };
  }
  if (mode === 'no-verify') {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

/**
 * Postgres-backed durable Broker implementing `FOR UPDATE SKIP LOCKED` fair multi-tenant queuing,
 * monotonic DB-clock lease fencing (`lease_version`), `job_events` + `LISTEN/NOTIFY` streaming,
 * keyset cursor pagination, batched artifact metadata inserts, and advisory-locked reaping.
 *
 * @param {{
 *   connectionString?: string;
 *   pool?: import('pg').Pool;
 *   max?: number;
 *   maxOrgConcurrency?: number;
 *   maxQueuedPerOrg?: number;
 *   telemetry?: any;
 *   connectionTimeoutMs?: number;
 *   scrubFn?: (v: any) => any;
 * }} config
 * @returns {import('./index.mjs').Broker}
 */
export function createPostgresBroker(config) {
  const ownsPool = !config.pool;
  const ssl = resolvePgSslOption(config.connectionString);
  const maxOrgConcurrency = Math.max(
    1,
    config.maxOrgConcurrency ?? Number(process.env.QAFORGE_MAX_ORG_CONCURRENCY || 64)
  );
  const maxQueuedPerOrg = Math.max(
    1,
    config.maxQueuedPerOrg ?? Number(process.env.QAFORGE_MAX_QUEUED_PER_ORG || 200)
  );
  const telemetry = config.telemetry || null;
  const pool =
    config.pool ||
    new Pool({
      connectionString: config.connectionString,
      max: config.max ?? Number(process.env.QAFORGE_PG_POOL_MAX || 20),
      connectionTimeoutMillis: config.connectionTimeoutMs ?? 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: Number(process.env.QAFORGE_PG_STATEMENT_TIMEOUT_MS || 15_000),
      query_timeout: Number(process.env.QAFORGE_PG_QUERY_TIMEOUT_MS || 15_000),
      ...(ssl ? { ssl } : {}),
    });
  pool.on('error', () => {
    // Prevent unhandled pool error events from crashing pods on DB restarts
  });

  const scrub = config.scrubFn || fallbackScrubSecrets;

  /**
   * @param {string} channel
   * @param {(payload: string) => void} onNotification
   * @returns {Promise<() => Promise<void>>}
   */
  async function listenChannel(channel, onNotification) {
    if (!config.connectionString) {
      return async () => {};
    }
    const client = new Client({
      connectionString: config.connectionString,
      connectionTimeoutMillis: config.connectionTimeoutMs ?? 5_000,
      ...(ssl ? { ssl } : {}),
    });
    client.on('error', () => {
      // Swallow transient disconnect errors; callers recover via DB queries / reconnect
    });
    await client.connect();
    client.on('notification', (msg) => {
      if (msg.channel === channel && typeof msg.payload === 'string') {
        onNotification(msg.payload);
      }
    });
    await client.query(`LISTEN ${channel}`);
    return async () => {
      try {
        await client.query(`UNLISTEN ${channel}`).catch(() => {});
        await client.end().catch(() => {});
      } catch {
        // Ignore teardown failures
      }
    };
  }

  return {
    pool,
    async getJobByIdempotencyKey(idempotencyKey) {
      const key = idempotencyKey?.trim();
      if (!key) return null;
      const res = await pool.query(`SELECT id FROM audit_jobs WHERE idempotency_key = $1 LIMIT 1`, [
        key,
      ]);
      return res.rows[0]?.id ? String(res.rows[0].id) : null;
    },
    async enqueue(job) {
      const dbStart = performance.now();
      const snapshot = sanitizeProjectSnapshot(job.project || {});
      const cleanOptions = scrub(job.options || {});
      const idempotencyKey = job.idempotencyKey?.trim() || null;
      const explicitJobId =
        typeof job.jobId === 'string' && job.jobId.trim() ? job.jobId.trim() : null;
      const traceId = resolveOrCreateTraceId(job.traceId);
      const fingerprint = scrub(
        job.environmentFingerprint || {
          triggerType: job.triggerType || 'MANUAL',
          viewport: cleanOptions.viewport || '1366x900+390x844',
          engineV2: Boolean(cleanOptions.enableEngineV2),
          releaseSha: snapshot.releaseSha || null,
        }
      );

      if (idempotencyKey) {
        const preExisting = await pool.query(
          `SELECT id FROM audit_jobs WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (preExisting.rows[0]?.id) {
          return { jobId: String(preExisting.rows[0].id), deduped: true };
        }
      }

      // Noisy-neighbor protection: enforce per-org queue depth ceiling before insertion
      const queueDepthRes = await pool.query(
        `SELECT COUNT(*)::int AS cnt
         FROM audit_jobs
         WHERE org_id = $1::uuid AND status IN ('queued', 'QUEUED')`,
        [job.orgId]
      );
      const queuedForOrg = Number(queueDepthRes.rows[0]?.cnt ?? 0);
      if (queuedForOrg >= maxQueuedPerOrg) {
        telemetry?.increment('backpressureRejectionsTotal');
        return {
          jobId: '',
          deduped: false,
          backpressured: true,
          queuedForOrg,
          limit: maxQueuedPerOrg,
          retryAfterSec: 15,
        };
      }

      if (idempotencyKey) {
        const inserted = await pool.query(
          `INSERT INTO audit_jobs (
             id, org_id, project_id, status, trigger_type, priority, max_attempts,
             idempotency_key, project_snapshot, payload_json, trace_id, environment_fingerprint
           )
           VALUES (COALESCE($11::uuid, gen_random_uuid()), $1::uuid, $2::uuid, 'queued', $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10::jsonb)
           ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING id`,
          [
            job.orgId,
            job.projectId,
            job.triggerType || 'MANUAL',
            job.priority ?? 100,
            job.maxAttempts ?? 3,
            idempotencyKey,
            JSON.stringify(snapshot),
            JSON.stringify(cleanOptions),
            traceId,
            JSON.stringify(fingerprint),
            explicitJobId,
          ]
        );
        telemetry?.observeDuration('dbQueryMs', performance.now() - dbStart);
        if (inserted.rows[0]?.id) {
          const jobId = String(inserted.rows[0].id);
          await pool.query(`SELECT pg_notify('job_queued', $1)`, [jobId]).catch(() => {});
          return { jobId, deduped: false };
        }
        const existing = await pool.query(
          `SELECT id FROM audit_jobs WHERE idempotency_key = $1 LIMIT 1`,
          [idempotencyKey]
        );
        if (existing.rows[0]?.id) {
          return { jobId: String(existing.rows[0].id), deduped: true };
        }
      }

      const inserted = await pool.query(
        `INSERT INTO audit_jobs (
           id, org_id, project_id, status, trigger_type, priority, max_attempts,
           project_snapshot, payload_json, trace_id, environment_fingerprint
         )
         VALUES (COALESCE($10::uuid, gen_random_uuid()), $1::uuid, $2::uuid, 'queued', $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9::jsonb)
         RETURNING id`,
        [
          job.orgId,
          job.projectId,
          job.triggerType || 'MANUAL',
          job.priority ?? 100,
          job.maxAttempts ?? 3,
          JSON.stringify(snapshot),
          JSON.stringify(cleanOptions),
          traceId,
          JSON.stringify(fingerprint),
          explicitJobId,
        ]
      );
      telemetry?.observeDuration('dbQueryMs', performance.now() - dbStart);
      const jobId = String(inserted.rows[0].id);
      await pool.query(`SELECT pg_notify('job_queued', $1)`, [jobId]).catch(() => {});
      return { jobId, deduped: false };
    },

    async claim(workerId, leaseMs) {
      const dbStart = performance.now();
      const safeLeaseMs = Math.max(1_000, Math.floor(leaseMs));
      const res = await pool.query(
        `WITH next_job AS (
           SELECT aj.id
           FROM audit_jobs aj
           WHERE aj.status IN ('queued', 'QUEUED')
             AND aj.attempt < aj.max_attempts
             AND (
               SELECT COUNT(*)::int
               FROM audit_jobs act
               WHERE act.org_id = aj.org_id
                 AND act.status IN ('claimed', 'running', 'cancel_requested')
             ) < $3::int
           ORDER BY
             (
               SELECT COUNT(*)::int
               FROM audit_jobs act
               WHERE act.org_id = aj.org_id
                 AND act.status IN ('claimed', 'running', 'cancel_requested')
             ) ASC,
             aj.priority ASC,
             aj.created_at ASC
           LIMIT 1
           FOR UPDATE OF aj SKIP LOCKED
         )
         UPDATE audit_jobs aj
         SET status = 'claimed',
             lease_owner = $1,
             lease_version = aj.lease_version + 1,
             lease_expires_at = NOW() + ($2::double precision * interval '1 millisecond'),
             heartbeat_at = NOW(),
             started_at = COALESCE(aj.started_at, NOW()),
             queue_wait_ms = COALESCE(
               aj.queue_wait_ms,
               GREATEST(0, ROUND(EXTRACT(EPOCH FROM (NOW() - aj.created_at)) * 1000))::bigint
             )
         FROM next_job
         WHERE aj.id = next_job.id
         RETURNING aj.*`,
        [workerId, safeLeaseMs, maxOrgConcurrency]
      );
      telemetry?.observeDuration('dbQueryMs', performance.now() - dbStart);
      const row = res.rows[0];
      if (!row) return null;
      const queueWaitMs =
        typeof row.queue_wait_ms === 'number' || typeof row.queue_wait_ms === 'string'
          ? Number(row.queue_wait_ms)
          : null;
      if (queueWaitMs !== null && Number.isFinite(queueWaitMs)) {
        telemetry?.observeDuration('queueWaitMs', queueWaitMs);
      }
      telemetry?.increment('fairQueueClaimsTotal');
      return {
        jobId: String(row.id),
        orgId: String(row.org_id),
        projectId: String(row.project_id),
        attempt: Number(row.attempt ?? 0),
        maxAttempts: Number(row.max_attempts ?? 3),
        leaseVersion: Number(row.lease_version ?? 1),
        status: String(row.status),
        triggerType: String(row.trigger_type || 'MANUAL'),
        traceId: row.trace_id ? String(row.trace_id) : null,
        queueWaitMs,
        project:
          row.project_snapshot && typeof row.project_snapshot === 'object'
            ? row.project_snapshot
            : {},
        options: row.payload_json && typeof row.payload_json === 'object' ? row.payload_json : {},
      };
    },

    async heartbeat(jobId, leaseVersion, leaseMs = 30_000) {
      const safeLeaseMs = Math.max(1_000, Math.floor(leaseMs));
      const res = await pool.query(
        `UPDATE audit_jobs
         SET heartbeat_at = NOW(),
             lease_expires_at = NOW() + ($3::double precision * interval '1 millisecond'),
             status = CASE WHEN status = 'claimed' THEN 'running' ELSE status END
         WHERE id = $1::uuid
           AND lease_version = $2::bigint
           AND status IN ('claimed', 'running', 'cancel_requested')
         RETURNING status, cancel_requested_at`,
        [jobId, leaseVersion, safeLeaseMs]
      );
      if (res.rowCount === 0) {
        return { ok: false, cancelRequested: false };
      }
      const row = res.rows[0];
      const cancelRequested = row.status === 'cancel_requested' || Boolean(row.cancel_requested_at);
      return { ok: true, cancelRequested };
    },

    async complete(jobId, leaseVersion, result) {
      const dbStart = performance.now();
      const cleanSummary = scrub(result.run || {});
      const coldStartMs =
        typeof result.coldStartMs === 'number' && Number.isFinite(result.coldStartMs)
          ? Math.max(0, Math.round(result.coldStartMs))
          : null;
      const executionMs =
        typeof result.executionMs === 'number' && Number.isFinite(result.executionMs)
          ? Math.max(0, Math.round(result.executionMs))
          : null;
      const res = await pool.query(
        `UPDATE audit_jobs
         SET status = 'succeeded',
             completed_at = NOW(),
             lease_owner = NULL,
             lease_expires_at = NULL,
             result_summary = $3::jsonb,
             cold_start_ms = COALESCE($4::bigint, cold_start_ms),
             execution_ms = COALESCE($5::bigint, execution_ms)
         WHERE id = $1::uuid
           AND lease_version = $2::bigint
           AND status IN ('claimed', 'running', 'cancel_requested')
         RETURNING id, status`,
        [jobId, leaseVersion, JSON.stringify(cleanSummary), coldStartMs, executionMs]
      );
      telemetry?.observeDuration('dbQueryMs', performance.now() - dbStart);
      if ((res.rowCount ?? 0) === 0) {
        return false;
      }
      if (Array.isArray(result.artifacts) && result.artifacts.length > 0) {
        const projectId = String(cleanSummary.projectId || '');
        if (projectId) {
          await this.recordArtifactsBatch?.(
            result.artifacts.map((art) => ({
              jobId,
              projectId,
              kind: art.kind,
              r2Key: art.r2Key,
              sha256: art.sha256,
              bytes: art.bytes,
              contentType: art.contentType,
            }))
          ).catch(() => {});
        }
      }
      return true;
    },

    async fail(jobId, leaseVersion, err, retryable) {
      const message = scrub(String(err?.message || 'Job failed'));
      const res = await pool.query(
        `UPDATE audit_jobs
         SET attempt = CASE
               WHEN $4::boolean AND attempt + 1 < max_attempts THEN attempt + 1
               ELSE attempt
             END,
             status = CASE
               WHEN NOT $4::boolean THEN 'failed'
               WHEN attempt + 1 >= max_attempts THEN 'dead'
               ELSE 'queued'
             END,
             lease_owner = NULL,
             lease_expires_at = NULL,
             completed_at = CASE
               WHEN (NOT $4::boolean) OR (attempt + 1 >= max_attempts) THEN NOW()
               ELSE NULL
             END,
             error_message = $3
         WHERE id = $1::uuid
           AND lease_version = $2::bigint
           AND status IN ('claimed', 'running', 'cancel_requested')
         RETURNING status, attempt, max_attempts`,
        [jobId, leaseVersion, message, Boolean(retryable)]
      );
      if ((res.rowCount ?? 0) === 0) {
        return false;
      }
      const row = res.rows[0];
      if (row.status === 'queued') {
        await pool.query(`SELECT pg_notify('job_queued', $1)`, [jobId]).catch(() => {});
      }
      return true;
    },

    async markCancelled(jobId, leaseVersion) {
      const res = await pool.query(
        `UPDATE audit_jobs
         SET status = 'cancelled',
             completed_at = NOW(),
             lease_owner = NULL,
             lease_expires_at = NULL
         WHERE id = $1::uuid
           AND lease_version = $2::bigint
           AND status IN ('claimed', 'running', 'cancel_requested')
         RETURNING id`,
        [jobId, leaseVersion]
      );
      return (res.rowCount ?? 0) > 0;
    },

    async releaseLeaseOnShutdown(jobId, leaseVersion) {
      const res = await pool.query(
        `UPDATE audit_jobs
         SET status = 'queued',
             lease_owner = NULL,
             lease_expires_at = NULL,
             heartbeat_at = NULL
         WHERE id = $1::uuid
           AND lease_version = $2::bigint
           AND status IN ('claimed', 'running')
         RETURNING id`,
        [jobId, leaseVersion]
      );
      if ((res.rowCount ?? 0) > 0) {
        await pool.query(`SELECT pg_notify('job_queued', $1)`, [jobId]).catch(() => {});
        return true;
      }
      return false;
    },

    async requestCancel(jobId, actorId = null) {
      const res = await pool.query(
        `UPDATE audit_jobs
         SET status = CASE
               WHEN status IN ('queued', 'QUEUED') THEN 'cancelled'
               WHEN status IN ('claimed', 'running') THEN 'cancel_requested'
               ELSE status
             END,
             cancel_requested_by = COALESCE(cancel_requested_by, $2::uuid),
             cancel_requested_at = COALESCE(cancel_requested_at, NOW()),
             completed_at = CASE WHEN status IN ('queued', 'QUEUED') THEN COALESCE(completed_at, NOW()) ELSE completed_at END
         WHERE id = $1::uuid
         RETURNING status`,
        [jobId, actorId]
      );
      if ((res.rowCount ?? 0) === 0) {
        return { found: false, cancelRequested: false };
      }
      const nextStatus = res.rows[0].status;
      return {
        found: true,
        cancelRequested:
          nextStatus === 'cancel_requested' ||
          nextStatus === 'cancelled' ||
          canTransitionJobStatus(nextStatus, 'cancel_requested'),
      };
    },

    async appendEvent(jobId, evt, leaseVersion) {
      const cleanData = scrub(evt.data || {});
      const level = evt.level || 'info';
      const query =
        typeof leaseVersion === 'number'
          ? `INSERT INTO job_events (job_id, level, type, data)
             SELECT aj.id, $2, $3, $4::jsonb
             FROM audit_jobs aj
             WHERE aj.id = $1::uuid AND aj.lease_version = $5::bigint
             RETURNING seq`
          : `INSERT INTO job_events (job_id, level, type, data)
             VALUES ($1::uuid, $2, $3, $4::jsonb)
             RETURNING seq`;
      const params =
        typeof leaseVersion === 'number'
          ? [jobId, level, evt.type, JSON.stringify(cleanData), leaseVersion]
          : [jobId, level, evt.type, JSON.stringify(cleanData)];

      const res = await pool.query(query, params);
      if ((res.rowCount ?? 0) === 0) {
        throw new Error(
          `Fenced appendEvent rejected for job ${jobId} (stale leaseVersion ${leaseVersion})`
        );
      }
      const seq = Number(res.rows[0].seq);
      await pool.query(`SELECT pg_notify('job_events', $1)`, [`${jobId}:${seq}`]).catch(() => {});
      return seq;
    },

    async getJob(jobId) {
      const res = await pool.query(`SELECT * FROM audit_jobs WHERE id = $1::uuid LIMIT 1`, [jobId]);
      const row = res.rows[0];
      return row ? mapJobRow(row) : null;
    },

    async listJobsByOrg({ orgId, limit = 25, cursor = null, status = null }) {
      const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
      let cursorTs = null;
      let cursorId = null;
      if (cursor) {
        try {
          const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
          const sep = decoded.indexOf('|');
          if (sep > 0) {
            cursorTs = decoded.slice(0, sep);
            cursorId = decoded.slice(sep + 1);
          }
        } catch {
          // Invalid cursor starts from head
        }
      }
      const res = await pool.query(
        `SELECT *
         FROM audit_jobs
         WHERE org_id = $1::uuid
           AND ($2::text IS NULL OR status = $2)
           AND (
             $3::timestamptz IS NULL
             OR (created_at, id) < ($3::timestamptz, $4::uuid)
           )
         ORDER BY created_at DESC, id DESC
         LIMIT $5::int`,
        [orgId, status || null, cursorTs, cursorId, safeLimit + 1]
      );
      const hasMore = res.rows.length > safeLimit;
      const slice = hasMore ? res.rows.slice(0, safeLimit) : res.rows;
      const items = slice.map(mapJobRow);
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last
          ? Buffer.from(`${last.createdAt}|${last.id}`, 'utf8').toString('base64url')
          : null;
      return { items, nextCursor };
    },

    async listEventsAfter(jobId, afterSeq = 0) {
      const res = await pool.query(
        `SELECT job_id, seq, ts, level, type, data
         FROM job_events
         WHERE job_id = $1::uuid AND seq > $2::bigint
         ORDER BY seq ASC`,
        [jobId, afterSeq]
      );
      return res.rows.map((r) => ({
        jobId: String(r.job_id),
        seq: Number(r.seq),
        ts: new Date(r.ts).toISOString(),
        level: String(r.level),
        type: String(r.type),
        data: r.data && typeof r.data === 'object' ? r.data : {},
      }));
    },

    async subscribeEvents(jobId, onEvent, afterSeq = 0) {
      let lastDispatchedSeq = Math.max(0, Number(afterSeq) || 0);
      let stopped = false;
      let draining = false;

      const drainFromSeq = async () => {
        if (stopped || draining) return;
        draining = true;
        try {
          const rows = await this.listEventsAfter(jobId, lastDispatchedSeq);
          for (const evt of rows) {
            if (evt.seq > lastDispatchedSeq) {
              lastDispatchedSeq = evt.seq;
              onEvent(evt);
            }
          }
        } finally {
          draining = false;
        }
      };

      const unlisten = await listenChannel('job_events', (payload) => {
        if (payload.startsWith(`${jobId}:`)) {
          void drainFromSeq();
        }
      });

      // Fallback poll keeps tailing resilient even if NOTIFY connection drops momentarily
      const pollTimer = setInterval(() => {
        if (!stopped) void drainFromSeq();
      }, 400);
      pollTimer.unref?.();

      return async () => {
        stopped = true;
        clearInterval(pollTimer);
        await unlisten();
      };
    },

    async waitForWork(timeoutMs, signal) {
      if (signal?.aborted) return;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      let unlisten = async () => {};
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', finish);
          resolve(undefined);
        };
        timer = setTimeout(finish, Math.max(50, timeoutMs));
        timer.unref?.();
        signal?.addEventListener('abort', finish, { once: true });
        void listenChannel('job_queued', () => finish())
          .then((u) => {
            unlisten = u;
            if (done) void u();
          })
          .catch(() => {
            // Fall back silently to timer sleep when LISTEN socket is unavailable
          });
      });
      await unlisten().catch(() => {});
    },

    async recordArtifact(artifact) {
      await pool.query(
        `INSERT INTO artifacts (job_id, project_id, kind, r2_key, sha256, bytes, content_type)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::bigint, $7)
         ON CONFLICT (job_id, r2_key) DO NOTHING`,
        [
          artifact.jobId,
          artifact.projectId,
          artifact.kind,
          artifact.r2Key,
          artifact.sha256,
          artifact.bytes,
          artifact.contentType,
        ]
      );
    },

    async recordArtifactsBatch(artifacts) {
      if (!Array.isArray(artifacts) || artifacts.length === 0) return 0;
      const jobIds = [];
      const projectIds = [];
      const kinds = [];
      const keys = [];
      const shas = [];
      const sizes = [];
      const types = [];
      for (const a of artifacts) {
        jobIds.push(a.jobId);
        projectIds.push(a.projectId);
        kinds.push(a.kind);
        keys.push(a.r2Key);
        shas.push(a.sha256);
        sizes.push(a.bytes);
        types.push(a.contentType);
      }
      const res = await pool.query(
        `INSERT INTO artifacts (job_id, project_id, kind, r2_key, sha256, bytes, content_type)
         SELECT *
         FROM UNNEST(
           $1::uuid[],
           $2::uuid[],
           $3::text[],
           $4::text[],
           $5::text[],
           $6::bigint[],
           $7::text[]
         )
         ON CONFLICT (job_id, r2_key) DO NOTHING`,
        [jobIds, projectIds, kinds, keys, shas, sizes, types]
      );
      return Number(res.rowCount ?? artifacts.length);
    },

    async findArtifactBySha256(projectId, sha256) {
      if (!projectId || !sha256) return null;
      const res = await pool.query(
        `SELECT r2_key, bytes, content_type
         FROM artifacts
         WHERE project_id = $1::uuid AND sha256 = $2
         LIMIT 1`,
        [projectId, sha256]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        r2Key: String(row.r2_key),
        bytes: Number(row.bytes ?? 0),
        contentType: String(row.content_type || 'application/octet-stream'),
      };
    },

    async getQueueDepth() {
      const res = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM audit_jobs WHERE status IN ('queued', 'QUEUED')`
      );
      return Number(res.rows[0]?.cnt ?? 0);
    },

    async reapExpiredLeases() {
      const lockClient = await pool.connect();
      let acquired = false;
      try {
        const lockRes = await lockClient.query(
          `SELECT pg_try_advisory_lock($1::bigint) AS acquired`,
          [REAPER_ADVISORY_LOCK_KEY]
        );
        acquired = Boolean(lockRes.rows[0]?.acquired);
        if (!acquired) {
          return { reclaimed: 0, deadLettered: 0 };
        }

        const expiredRes = await lockClient.query(
          `UPDATE audit_jobs
           SET attempt = CASE
                 WHEN attempt + 1 < max_attempts THEN attempt + 1
                 ELSE attempt
               END,
               status = CASE
                 WHEN attempt + 1 >= max_attempts THEN 'dead'
                 ELSE 'queued'
               END,
               lease_owner = NULL,
               lease_expires_at = NULL,
               completed_at = CASE
                 WHEN attempt + 1 >= max_attempts THEN NOW()
                 ELSE NULL
               END,
               error_message = CASE
                 WHEN attempt + 1 >= max_attempts
                   THEN COALESCE(error_message, 'Lease expired after reaching max_attempts')
                 ELSE error_message
               END
           WHERE status IN ('claimed', 'running', 'cancel_requested')
             AND lease_expires_at IS NOT NULL
             AND lease_expires_at < NOW()
           RETURNING id, status, attempt, max_attempts, lease_version`
        );

        let reclaimed = 0;
        let deadLettered = 0;
        for (const row of expiredRes.rows) {
          const jobId = String(row.id);
          if (row.status === 'dead') {
            deadLettered += 1;
            const seqRes = await lockClient.query(
              `INSERT INTO job_events (job_id, level, type, data)
               VALUES ($1::uuid, 'error', 'error', $2::jsonb)
               RETURNING seq`,
              [
                jobId,
                JSON.stringify({
                  error: `Job moved to dead-letter state after lease expiry at attempt ${row.attempt + 1}/${row.max_attempts}.`,
                  reason: 'lease_expired_max_attempts',
                }),
              ]
            );
            const seq = seqRes.rows[0]?.seq;
            if (seq !== undefined) {
              await lockClient
                .query(`SELECT pg_notify('job_events', $1)`, [`${jobId}:${seq}`])
                .catch(() => {});
            }
          } else {
            reclaimed += 1;
            const seqRes = await lockClient.query(
              `INSERT INTO job_events (job_id, level, type, data)
               VALUES ($1::uuid, 'warn', 'log', $2::jsonb)
               RETURNING seq`,
              [
                jobId,
                JSON.stringify({
                  line: `Reclaimed expired worker lease; requeued for attempt ${Number(row.attempt) + 1}/${row.max_attempts}.`,
                }),
              ]
            );
            const seq = seqRes.rows[0]?.seq;
            if (seq !== undefined) {
              await lockClient
                .query(`SELECT pg_notify('job_events', $1)`, [`${jobId}:${seq}`])
                .catch(() => {});
            }
            await lockClient.query(`SELECT pg_notify('job_queued', $1)`, [jobId]).catch(() => {});
          }
        }
        return { reclaimed, deadLettered };
      } finally {
        if (acquired) {
          await lockClient
            .query(`SELECT pg_advisory_unlock($1::bigint)`, [REAPER_ADVISORY_LOCK_KEY])
            .catch(() => {});
        }
        lockClient.release();
      }
    },

    async close() {
      if (ownsPool) {
        await pool.end().catch(() => {});
      }
    },
  };
}

export { TERMINAL_JOB_STATUSES };
