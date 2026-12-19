import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPostgresBroker } from '../worker/broker/postgresBroker.mjs';
import { startExecutor } from '../worker/executor/main.mjs';
import { createBackendTelemetry } from '../worker/telemetry/observability.mjs';
import {
  startEphemeralPostgres,
  startMockR2Server,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from './lib/testInfra.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

/**
 * @param {number[]} sorted
 * @param {number} p
 */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

async function main() {
  const engine = await import(path.join(repoRoot, 'dist-worker', 'engine.mjs'));
  const pgCluster = await startEphemeralPostgres();
  const mockR2 = await startMockR2Server();

  const targetServer = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      `<!doctype html><html lang="en"><head><title>Bench App</title></head><body><main><h1>OK</h1><button type="button">Check</button></main></body></html>`
    );
  });
  await new Promise((r) => targetServer.listen(0, '127.0.0.1', () => r(undefined)));
  const port = /** @type {{ port: number }} */ (targetServer.address()).port;
  const targetUrl = `http://127.0.0.1:${port}`;

  try {
    const project = {
      id: TEST_PROJECT_ID,
      name: 'Benchmark Target',
      baseUrl: targetUrl,
      allowedDomains: ['127.0.0.1'],
      destructiveActionsBlocked: true,
      storageStateJson: JSON.stringify({
        cookies: [{ name: 'bench_sid', value: 'v1', domain: '127.0.0.1', path: '/' }],
      }),
      createdAt: new Date().toISOString(),
    };

    // 1. Cold Chromium Launch vs Warm Pre-Warmed BrowserPool (6 sequential audits each)
    const coldAcquireSamples = [];
    const coldTotalSamples = [];
    for (let i = 0; i < 6; i += 1) {
      const t0 = performance.now();
      const run = await engine.runPlaywrightAudit(project, {
        reuseBrowserPool: false,
        allowPrivateTargets: true,
        maxPages: 1,
        maxActionsPerPage: 0,
        captureScreenshots: false,
        recordVideo: false,
      });
      coldTotalSamples.push(performance.now() - t0);
      coldAcquireSamples.push(run.startupMetrics?.acquireMs ?? 0);
    }

    // Prime 1 cold start on pool, then measure 6 pooled warm audits
    await engine.runPlaywrightAudit(project, {
      reuseBrowserPool: true,
      allowPrivateTargets: true,
      maxPages: 1,
      maxActionsPerPage: 0,
      captureScreenshots: false,
      recordVideo: false,
    });
    const warmAcquireSamples = [];
    const warmTotalSamples = [];
    for (let i = 0; i < 6; i += 1) {
      const t0 = performance.now();
      const run = await engine.runPlaywrightAudit(project, {
        reuseBrowserPool: true,
        allowPrivateTargets: true,
        maxPages: 1,
        maxActionsPerPage: 0,
        captureScreenshots: false,
        recordVideo: false,
      });
      warmTotalSamples.push(performance.now() - t0);
      warmAcquireSamples.push(run.startupMetrics?.acquireMs ?? 0);
    }
    await engine.sharedBrowserPool.closeAll();

    // 2. N+1 Sequential Artifact INSERTs vs UNNEST Batch INSERT (15 artifacts)
    const telemetry = createBackendTelemetry();
    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      telemetry,
      maxOrgConcurrency: 2,
    });

    const jobSequential = await broker.enqueue({
      orgId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      project: { id: TEST_PROJECT_ID, baseUrl: targetUrl },
    });
    const cSeq = await broker.claim('bench-seq', 10_000);
    const nPlusOneStart = performance.now();
    for (let i = 0; i < 15; i += 1) {
      await broker.recordArtifact({
        jobId: jobSequential.jobId,
        projectId: TEST_PROJECT_ID,
        kind: 'screenshot',
        r2Key: `runs/seq/shot-${i}.png`,
        sha256: crypto.createHash('sha256').update(`seq-${i}`).digest('hex'),
        bytes: 4096,
        contentType: 'image/png',
      });
    }
    const nPlusOneMs = Math.round((performance.now() - nPlusOneStart) * 100) / 100;
    if (cSeq) {
      await broker.complete(jobSequential.jobId, cSeq.leaseVersion, {
        run: { id: 'seq', projectId: TEST_PROJECT_ID },
      });
    }

    const jobBatch = await broker.enqueue({
      orgId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      project: { id: TEST_PROJECT_ID, baseUrl: targetUrl },
    });
    const cBatch = await broker.claim('bench-batch', 10_000);
    const batchStart = performance.now();
    await broker.recordArtifactsBatch?.(
      Array.from({ length: 15 }, (_, i) => ({
        jobId: jobBatch.jobId,
        projectId: TEST_PROJECT_ID,
        kind: 'screenshot',
        r2Key: `runs/batch/shot-${i}.png`,
        sha256: crypto.createHash('sha256').update(`batch-${i}`).digest('hex'),
        bytes: 4096,
        contentType: 'image/png',
      }))
    );
    const batchMs = Math.round((performance.now() - batchStart) * 100) / 100;
    if (cBatch) {
      await broker.complete(jobBatch.jobId, cBatch.leaseVersion, {
        run: { id: 'batch', projectId: TEST_PROJECT_ID },
      });
    }

    // 3. Content-Addressed Artifact Deduplication across 5 consecutive identical runs (128 KB each)
    const sampleBuf = crypto.randomBytes(128 * 1024);
    const sampleDataUrl = `data:video/webm;base64,${sampleBuf.toString('base64')}`;
    let r2Uploads = 0;
    /** @type {typeof fetch} */
    const dedupFetch = (input, init) => {
      if ((init?.method || 'GET').toUpperCase() === 'PUT') r2Uploads += 1;
      return fetch(input, init);
    };
    const fakeEngine = {
      ...engine,
      runPlaywrightAudit: async (/** @type {{ id: string }} */ proj) => ({
        id: `run-${crypto.randomBytes(4).toString('hex')}`,
        projectId: proj.id,
        status: 'PASSED',
        replayVideoUrl: sampleDataUrl,
        defects: [],
        scripts: [],
        startupMetrics: { warmReused: true, acquireMs: 0.4, setupCacheHit: true },
      }),
    };
    let doneCount = 0;
    const exec = startExecutor({
      broker,
      engine: fakeEngine,
      telemetry,
      env: { ...mockR2.envVars, QAFORGE_ALLOW_PRIVATE_TARGETS: 'true' },
      idleWaitMs: 25,
      fetchFn: dedupFetch,
      onJobCompleted: (_id, status) => {
        if (status === 'succeeded') doneCount += 1;
      },
    });
    for (let i = 0; i < 5; i += 1) {
      await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: targetUrl },
      });
    }
    const deadline = Date.now() + 10_000;
    while (doneCount < 5 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30));
    }
    await exec.stop();
    await broker.close();

    coldAcquireSamples.sort((a, b) => a - b);
    coldTotalSamples.sort((a, b) => a - b);
    warmAcquireSamples.sort((a, b) => a - b);
    warmTotalSamples.sort((a, b) => a - b);

    const summary = {
      browserStartup: {
        coldAcquireP50Ms: percentile(coldAcquireSamples, 50),
        coldAcquireP95Ms: percentile(coldAcquireSamples, 95),
        warmAcquireP50Ms: percentile(warmAcquireSamples, 50),
        warmAcquireP95Ms: percentile(warmAcquireSamples, 95),
        acquireSpeedupFactor:
          Math.round(
            (percentile(coldAcquireSamples, 50) /
              Math.max(0.05, percentile(warmAcquireSamples, 50))) *
              10
          ) / 10,
        coldAuditTotalP50Ms: percentile(coldTotalSamples, 50),
        warmAuditTotalP50Ms: percentile(warmTotalSamples, 50),
      },
      artifactSqlBatching: {
        nPlusOne15QueriesMs: nPlusOneMs,
        unnest1QueryMs: batchMs,
        queryReduction: '15 -> 1',
      },
      contentAddressedDedup: {
        runsCompleted: doneCount,
        r2PutUploadsPerformed: r2Uploads,
        bytesUploadedToR2: r2Uploads * sampleBuf.byteLength,
        bytesSavedViaDedup: telemetry.snapshot().counters.artifactDedupBytesSavedTotal,
        dedupHits: telemetry.snapshot().counters.artifactDedupHitsTotal,
      },
      heapUsedMb: Math.round((process.memoryUsage().heapUsed / (1024 * 1024)) * 10) / 10,
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await Promise.all([
      new Promise((r) => targetServer.close(() => r(undefined))),
      mockR2.stop(),
      pgCluster.stop(),
    ]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
