import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createPostgresBroker } from '../worker/broker/postgresBroker.mjs';
import { startLeaseReaper } from '../worker/control/reaper.mjs';
import { startExecutor } from '../worker/executor/main.mjs';
import {
  checkDistributedRateLimit,
  createServiceCircuitBreaker,
} from '../worker/infraResilience.mjs';
import {
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  getFreePort,
  startEphemeralPostgres,
  startEphemeralRedis,
  startMockR2Server,
} from './lib/testInfra.mjs';

/**
 * Starts a fault-injectable TCP proxy in front of Postgres so `chaos.mjs` can simulate a live
 * DB outage / restart mid-execution and restore connectivity seamlessly.
 * @param {number} targetPort
 */
async function startFaultyTcpProxy(targetPort) {
  let dropTraffic = false;
  /** @type {Set<net.Socket>} */
  const activeSockets = new Set();
  const proxyPort = await getFreePort();

  const server = net.createServer((clientSock) => {
    if (dropTraffic) {
      clientSock.destroy();
      return;
    }
    const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
    activeSockets.add(clientSock);
    activeSockets.add(upstream);

    const cleanup = () => {
      activeSockets.delete(clientSock);
      activeSockets.delete(upstream);
      clientSock.destroy();
      upstream.destroy();
    };

    clientSock.on('error', cleanup);
    upstream.on('error', cleanup);
    clientSock.on('close', cleanup);
    upstream.on('close', cleanup);
    clientSock.pipe(upstream);
    upstream.pipe(clientSock);
  });

  await new Promise((resolve) => server.listen(proxyPort, '127.0.0.1', () => resolve(undefined)));
  return {
    port: proxyPort,
    breakConnections() {
      dropTraffic = true;
      for (const s of activeSockets) s.destroy();
      activeSockets.clear();
    },
    restoreConnections() {
      dropTraffic = false;
    },
    async stop() {
      this.breakConnections();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}

async function main() {
  const engineUrl = new URL('../dist-worker/engine.mjs', import.meta.url).href;
  const engine = await import(engineUrl);

  const [pgCluster, redisCluster, mockR2] = await Promise.all([
    startEphemeralPostgres(),
    startEphemeralRedis(),
    startMockR2Server(),
  ]);

  // R2 HTTP fault-injection proxy: rejects first 2 UploadPart requests with HTTP 503
  let r2Inject5xxRemaining = 2;
  const r2ProxyPort = await getFreePort();
  const r2Proxy = http.createServer((req, res) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'PUT' && url.searchParams.has('partNumber') && r2Inject5xxRemaining > 0) {
        r2Inject5xxRemaining -= 1;
        res.statusCode = 503;
        res.end('Simulated R2 503 transient failure');
        return;
      }
      const upstream = await fetch(`${mockR2.endpointUrl}${req.url}`, {
        method: req.method,
        headers: /** @type {Record<string, string>} */ ({
          ...(req.headers['content-type']
            ? { 'content-type': String(req.headers['content-type']) }
            : {}),
        }),
        body:
          req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE'
            ? undefined
            : body,
      });
      res.statusCode = upstream.status;
      upstream.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await upstream.arrayBuffer()));
    });
  });
  await new Promise((resolve) =>
    r2Proxy.listen(r2ProxyPort, '127.0.0.1', () => resolve(undefined))
  );
  const faultyR2Endpoint = `http://127.0.0.1:${r2ProxyPort}`;

  const pgProxy = await startFaultyTcpProxy(pgCluster.port);
  const proxyPgUrl = `postgres://postgres@127.0.0.1:${pgProxy.port}/postgres`;

  const broker = createPostgresBroker({ connectionString: proxyPgUrl, max: 16 });
  const reaper = startLeaseReaper({ broker, intervalMs: 250 });

  const jobCount = 12;
  const completedVerdicts = new Map();
  let killedOnce = false;

  const chaosEngine = {
    ...engine,
    /**
     * @param {any} project
     * @param {any} opts
     */
    async runPlaywrightAudit(project, opts) {
      // Simulate realistic async audit work producing a WebM artifact so multipart + leases overlap chaos events
      await new Promise((r) => setTimeout(r, 120));
      if (opts?.signal?.aborted) {
        throw new Error('Aborted');
      }
      return {
        id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        projectId: project.id,
        projectName: project.name,
        targetUrl: project.baseUrl,
        triggerType: opts?.triggerType || 'MANUAL',
        status: 'PASSED',
        executionMode: 'playwright-chromium',
        pagesCrawledCount: 1,
        actionsExecutedCount: 2,
        defectsCount: 0,
        intermittentWarningsCount: 0,
        durationMs: 120,
        crawlNodes: [],
        steps: [],
        defects: [],
        scripts: [],
        replayVideoUrl: `data:video/webm;base64,${Buffer.alloc(32 * 1024, 0x41).toString('base64')}`,
        logs: ['Chaos audit complete'],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      };
    },
  };

  const r2Env = {
    NODE_ENV: 'test',
    QAFORGE_FF_DISTRIBUTED: 'true',
    R2_ACCOUNT_ID: 'chaos',
    R2_ACCESS_KEY_ID: 'chaos-key',
    R2_SECRET_ACCESS_KEY: 'chaos-secret',
    R2_BUCKET: 'qaforge-chaos',
    R2_ENDPOINT_URL: faultyR2Endpoint,
  };

  const execA = startExecutor({
    workerId: 'chaos-exec-a',
    broker,
    engine: chaosEngine,
    env: r2Env,
    leaseMs: 1200,
    heartbeatIntervalMs: 300,
    r2PartSizeBytes: 8 * 1024,
    onJobCompleted: (jobId, status) => {
      if (status === 'succeeded') {
        completedVerdicts.set(jobId, (completedVerdicts.get(jobId) || 0) + 1);
      }
    },
  });

  const execB = startExecutor({
    workerId: 'chaos-exec-b',
    broker,
    engine: chaosEngine,
    env: r2Env,
    leaseMs: 1200,
    heartbeatIntervalMs: 300,
    r2PartSizeBytes: 8 * 1024,
    onJobCompleted: (jobId, status) => {
      if (status === 'succeeded') {
        completedVerdicts.set(jobId, (completedVerdicts.get(jobId) || 0) + 1);
      }
    },
  });

  const execC = startExecutor({
    workerId: 'chaos-exec-c',
    broker,
    engine: chaosEngine,
    env: r2Env,
    leaseMs: 1200,
    heartbeatIntervalMs: 300,
    r2PartSizeBytes: 8 * 1024,
    onJobCompleted: (jobId, status) => {
      if (status === 'succeeded') {
        completedVerdicts.set(jobId, (completedVerdicts.get(jobId) || 0) + 1);
      }
    },
  });

  try {
    /** @type {string[]} */
    const jobIds = [];
    for (let i = 0; i < jobCount; i += 1) {
      const enq = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: {
          id: TEST_PROJECT_ID,
          orgId: TEST_ORG_ID,
          name: `Chaos Target ${i}`,
          baseUrl: `https://example.com/page-${i}`,
          allowedDomains: ['example.com'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        maxAttempts: 4,
        idempotencyKey: `chaos-job-${i}`,
      });
      jobIds.push(enq.jobId);
    }

    // Inject Fault 1: Kill execA mid-flight (simulated ungraceful pod death)
    await new Promise((r) => setTimeout(r, 250));
    if (!killedOnce) {
      killedOnce = true;
      await execA.stop();
    }

    // Inject Fault 2: Kill Redis server mid-run & verify memory fallback rate limiter works
    await redisCluster.stop();
    const rateRes = await checkDistributedRateLimit({
      memoryBuckets: new Map(),
      clientKey: 'chaos-ip',
      limit: 10,
      windowMs: 60_000,
      redisUrl: redisCluster.redisUrl,
      redisToken: 'down',
      circuitBreaker: createServiceCircuitBreaker('redis', { failureThreshold: 1 }),
    });
    assert.equal(rateRes.allowed, true);
    assert.equal(
      rateRes.source,
      'memory',
      'Rate limiter must fall back cleanly to memory on Redis outage'
    );

    // Inject Fault 3: Drop Postgres proxy for 600ms (DB restart) and restore
    pgProxy.breakConnections();
    await new Promise((r) => setTimeout(r, 600));
    pgProxy.restoreConnections();

    // Wait for all jobs to reach terminal status cleanly using direct pgCluster pool for verification
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const res = await pgCluster.pool.query(
        `SELECT status, count(*)::int AS cnt FROM audit_jobs WHERE id = ANY($1::uuid[]) GROUP BY status`,
        [jobIds]
      );
      const totalTerminal = res.rows
        .filter((r) => ['succeeded', 'failed', 'dead', 'cancelled'].includes(r.status))
        .reduce((s, r) => s + r.cnt, 0);
      if (totalTerminal === jobCount) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    const finalRows = await pgCluster.pool.query(
      `SELECT id, status FROM audit_jobs WHERE id = ANY($1::uuid[])`,
      [jobIds]
    );
    const nonTerminal = finalRows.rows.filter(
      (r) => !['succeeded', 'failed', 'dead', 'cancelled'].includes(r.status)
    );
    const succeeded = finalRows.rows.filter((r) => r.status === 'succeeded');
    const duplicateVerdicts = Array.from(completedVerdicts.values()).filter(
      (cnt) => cnt > 1
    ).length;
    const activeIncompleteUploads = mockR2.activeMultipartUploads.size;
    const orphanCount = await pgCluster.pool.query(
      `SELECT count(*)::int AS cnt
       FROM artifacts a
       LEFT JOIN audit_jobs j ON j.id = a.job_id
       WHERE j.id IS NULL OR j.status NOT IN ('succeeded')`
    );

    assert.equal(nonTerminal.length, 0, `Expected 0 non-terminal jobs, got ${nonTerminal.length}`);
    assert.equal(
      succeeded.length,
      jobCount,
      `Expected ${jobCount} succeeded jobs, got ${succeeded.length}`
    );
    assert.equal(duplicateVerdicts, 0, 'Duplicate verdicts detected');
    assert.equal(
      activeIncompleteUploads,
      0,
      `Expected 0 active incomplete R2 multipart uploads, got ${activeIncompleteUploads}`
    );
    assert.equal(orphanCount.rows[0].cnt, 0, 'Orphan artifact rows found');

    console.log(
      `[CHAOS PASSED] jobs=${succeeded.length}/${jobCount}, lost=0, duplicate_verdicts=0, orphan_r2_objects=0, r2_5xx_injected=${2 - r2Inject5xxRemaining}, pg_restart_recovered=true, redis_outage_fallback=memory`
    );
  } finally {
    await execB.stop().catch(() => {});
    await execC.stop().catch(() => {});
    reaper.stop();
    await broker.close().catch(() => {});
    await pgProxy.stop().catch(() => {});
    await new Promise((resolve) => r2Proxy.close(() => resolve(undefined)));
    await Promise.all([pgCluster.stop(), mockR2.stop()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
