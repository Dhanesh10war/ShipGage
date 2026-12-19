import { createClient } from 'redis';

const JOBS_STREAM_KEY = 'qaforge:jobs:stream';

/**
 * Optional Redis Streams accelerator over PostgresBroker (`REDIS_URL` = tcp `redis://...`).
 * Postgres remains the system of record for job state, leases, fencing (`lease_version`), and
 * `job_events`; Redis carries `XADD`/`XREADGROUP`/`XAUTOCLAIM` work notifications and Pub/Sub
 * event fan-out. If Redis becomes temporarily unreachable, claims fall back cleanly to Postgres.
 *
 * @param {{
 *   redisUrl: string;
 *   postgresBroker: import('./index.mjs').Broker;
 *   consumerGroup?: string;
 * }} config
 * @returns {import('./index.mjs').Broker}
 */
export function createRedisStreamsBroker(config) {
  const group = config.consumerGroup || 'qaforge-executors';
  const pg = config.postgresBroker;

  const makeClient = () => {
    const c = createClient({
      url: config.redisUrl,
      socket: {
        connectTimeout: 800,
        reconnectStrategy: false,
      },
    });
    c.on('error', () => {
      // Keep worker resilient if Redis restarts; Postgres remains system of record
    });
    return c;
  };

  let cmdClient = makeClient();
  /** @type {Promise<void> | null} */
  let readyPromise = null;
  let cooldownUntil = 0;
  let closed = false;

  async function ensureConnected() {
    if (closed) throw new Error('RedisStreamsBroker closed');
    if (cmdClient.isReady) return;
    if (Date.now() < cooldownUntil) {
      throw new Error('Redis fast-fallback cooldown active');
    }
    if (!readyPromise) {
      readyPromise = (async () => {
        try {
          if (!cmdClient.isOpen) {
            cmdClient = makeClient();
            await cmdClient.connect();
          }
          try {
            await cmdClient.xGroupCreate(JOBS_STREAM_KEY, group, '0', { MKSTREAM: true });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.includes('BUSYGROUP')) {
              throw err;
            }
          }
        } catch (err) {
          cooldownUntil = Date.now() + 5_000;
          throw err;
        }
      })().finally(() => {
        readyPromise = null;
      });
    }
    await readyPromise;
  }

  return {
    async enqueue(job) {
      const res = await pg.enqueue(job);
      if (!res.deduped) {
        try {
          await ensureConnected();
          await cmdClient.xAdd(JOBS_STREAM_KEY, '*', {
            jobId: res.jobId,
            enqueuedAt: String(Date.now()),
          });
        } catch {
          // Postgres already persisted the queued row; executor fallback claim picks it up
        }
      }
      return res;
    },

    async claim(workerId, leaseMs) {
      try {
        await ensureConnected();
        // Reclaim stale unacked stream entries first via XAUTOCLAIM
        const reclaimed = await cmdClient
          .xAutoClaim(JOBS_STREAM_KEY, group, workerId, Math.max(2_000, leaseMs), '0-0', {
            COUNT: 1,
          })
          .catch(() => null);
        if (reclaimed && Array.isArray(reclaimed.messages) && reclaimed.messages.length > 0) {
          for (const m of reclaimed.messages) {
            if (m && m.id) {
              await cmdClient.xAck(JOBS_STREAM_KEY, group, m.id).catch(() => {});
            }
          }
        } else {
          const entries = await cmdClient
            .xReadGroup(group, workerId, [{ key: JOBS_STREAM_KEY, id: '>' }], { COUNT: 1 })
            .catch(() => null);
          if (Array.isArray(entries)) {
            for (const streamEntry of entries) {
              for (const msg of streamEntry.messages || []) {
                await cmdClient.xAck(JOBS_STREAM_KEY, group, msg.id).catch(() => {});
              }
            }
          }
        }
      } catch {
        // Ignore Redis errors and defer to authoritative Postgres SKIP LOCKED claim
      }
      return pg.claim(workerId, leaseMs);
    },

    heartbeat: (jobId, leaseVersion, leaseMs) => pg.heartbeat(jobId, leaseVersion, leaseMs),
    complete: (jobId, leaseVersion, result) => pg.complete(jobId, leaseVersion, result),
    fail: (jobId, leaseVersion, err, retryable) => pg.fail(jobId, leaseVersion, err, retryable),
    markCancelled: (jobId, leaseVersion) => pg.markCancelled(jobId, leaseVersion),

    async releaseLeaseOnShutdown(jobId, leaseVersion) {
      const released = await pg.releaseLeaseOnShutdown(jobId, leaseVersion);
      if (released) {
        try {
          await ensureConnected();
          await cmdClient.xAdd(JOBS_STREAM_KEY, '*', {
            jobId,
            releasedAt: String(Date.now()),
          });
        } catch {
          // Postgres status='queued' remains authoritative
        }
      }
      return released;
    },

    requestCancel: (jobId, actorId) => pg.requestCancel(jobId, actorId),

    async appendEvent(jobId, evt, leaseVersion) {
      const seq = await pg.appendEvent(jobId, evt, leaseVersion);
      try {
        await ensureConnected();
        await cmdClient.publish(
          `qaforge:job_events:${jobId}`,
          JSON.stringify({ jobId, seq, type: evt.type })
        );
      } catch {
        // Postgres pg_notify + polling tailers still observe the persisted event
      }
      return seq;
    },

    getJob: (jobId) => pg.getJob(jobId),
    listJobsByOrg: (params) =>
      pg.listJobsByOrg
        ? pg.listJobsByOrg(params)
        : Promise.resolve({ items: [], nextCursor: null }),
    listEventsAfter: (jobId, afterSeq) => pg.listEventsAfter(jobId, afterSeq),

    async subscribeEvents(jobId, onEvent, afterSeq = 0) {
      let lastDispatched = Math.max(0, Number(afterSeq) || 0);
      let stopped = false;

      const pgUnsub = await pg.subscribeEvents(
        jobId,
        (evt) => {
          if (evt.seq > lastDispatched) {
            lastDispatched = evt.seq;
            onEvent(evt);
          }
        },
        lastDispatched
      );

      let subClient = null;
      try {
        await ensureConnected();
        subClient = cmdClient.duplicate();
        subClient.on('error', () => {});
        await subClient.connect();
        await subClient.subscribe(`qaforge:job_events:${jobId}`, async () => {
          if (stopped) return;
          const missed = await pg.listEventsAfter(jobId, lastDispatched).catch(() => []);
          for (const evt of missed) {
            if (evt.seq > lastDispatched) {
              lastDispatched = evt.seq;
              onEvent(evt);
            }
          }
        });
      } catch {
        // Postgres LISTEN/NOTIFY subscription remains active even if Redis Pub/Sub fails
      }

      return async () => {
        stopped = true;
        if (subClient) {
          await subClient.unsubscribe(`qaforge:job_events:${jobId}`).catch(() => {});
          await subClient.quit().catch(() => {});
        }
        await pgUnsub();
      };
    },

    async waitForWork(timeoutMs, signal) {
      try {
        await ensureConnected();
        if (signal?.aborted) return;
        // Wait briefly on XREADGROUP notification without losing Postgres LISTEN compatibility
        await cmdClient.xReadGroup(
          group,
          `waiter-${process.pid}`,
          [{ key: JOBS_STREAM_KEY, id: '>' }],
          { COUNT: 1, BLOCK: Math.max(50, Math.min(timeoutMs, 1_000)), NOACK: true }
        );
      } catch {
        await pg.waitForWork(timeoutMs, signal);
      }
    },

    recordArtifact: (artifact) => pg.recordArtifact(artifact),
    recordArtifactsBatch: (artifacts) =>
      pg.recordArtifactsBatch ? pg.recordArtifactsBatch(artifacts) : Promise.resolve(0),
    findArtifactBySha256: (projectId, sha256) =>
      pg.findArtifactBySha256 ? pg.findArtifactBySha256(projectId, sha256) : Promise.resolve(null),
    getQueueDepth: () => pg.getQueueDepth(),
    reapExpiredLeases: () => pg.reapExpiredLeases(),

    async close() {
      closed = true;
      if (cmdClient.isReady) {
        await cmdClient.quit().catch(() => {});
      } else if (cmdClient.isOpen) {
        cmdClient.destroy();
      }
      await pg.close();
    },
  };
}
