// @vitest-environment node
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildR2ConfigFromEnv,
  createR2PresignedGetUrl,
  decodeDataUrlBytes,
  signR2RequestHeaders,
} from '../../src/engine/r2Storage';
import { scrubSecrets } from '../../src/engine/urlSecurity';
import { createPostgresBroker } from '../../worker/broker/postgresBroker.mjs';
import {
  assertJobTransition,
  canTransitionJobStatus,
  normalizeJobStatus,
} from '../../worker/broker/stateMachine.mjs';
import { createControlServer } from '../../worker/control/server.mjs';
import { startExecutor } from '../../worker/executor/main.mjs';
import { createBackendTelemetry } from '../../worker/telemetry/observability.mjs';
import {
  startEphemeralPostgres,
  startMockR2Server,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from '../../scripts/lib/testInfra.mjs';

const WORKER_SECRET = 'systems-upgrade-test-secret';

describe('Backend Systems Architecture: State Machine, Fair Queue, Backpressure & CAS Dedup', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;
  let mockR2: Awaited<ReturnType<typeof startMockR2Server>>;

  const ORG_NOISY = '00000000-0000-4000-8000-0000000000a1';
  const PROJ_NOISY = '00000000-0000-4000-8000-0000000000a2';
  const ORG_QUIET = '00000000-0000-4000-8000-0000000000b1';
  const PROJ_QUIET = '00000000-0000-4000-8000-0000000000b2';

  beforeAll(async () => {
    [pgCluster, mockR2] = await Promise.all([startEphemeralPostgres(), startMockR2Server()]);
    await pgCluster.pool.query(
      `INSERT INTO organizations (id, name) VALUES ($1::uuid, 'Noisy Neighbor'), ($2::uuid, 'Quiet Tenant') ON CONFLICT DO NOTHING`,
      [ORG_NOISY, ORG_QUIET]
    );
    await pgCluster.pool.query(
      `INSERT INTO projects (id, org_id, name, base_url, allowed_domains)
       VALUES
         ($1::uuid, $2::uuid, 'Noisy App', 'http://127.0.0.1', ARRAY['127.0.0.1']),
         ($3::uuid, $4::uuid, 'Quiet App', 'http://127.0.0.1', ARRAY['127.0.0.1'])
       ON CONFLICT DO NOTHING`,
      [PROJ_NOISY, ORG_NOISY, PROJ_QUIET, ORG_QUIET]
    );
  }, 30_000);

  afterAll(async () => {
    await Promise.all([pgCluster?.stop(), mockR2?.stop()]);
  }, 20_000);

  it('enforces strict job state machine transitions and rejects backward/illegal moves', () => {
    expect(normalizeJobStatus('COMPLETED')).toBe('succeeded');
    expect(normalizeJobStatus('TIMED_OUT')).toBe('dead');

    expect(canTransitionJobStatus('queued', 'claimed')).toBe(true);
    expect(canTransitionJobStatus('claimed', 'running')).toBe(true);
    expect(canTransitionJobStatus('running', 'cancel_requested')).toBe(true);
    expect(canTransitionJobStatus('cancel_requested', 'cancelled')).toBe(true);

    expect(canTransitionJobStatus('queued', 'succeeded')).toBe(false);
    expect(canTransitionJobStatus('succeeded', 'queued')).toBe(false);
    expect(canTransitionJobStatus('dead', 'running')).toBe(false);
    expect(() => assertJobTransition('job-x', 'succeeded', 'queued')).toThrow(/Illegal job state/i);
  });

  it('prevents noisy-neighbor starvation via weighted fair claim and per-org concurrency cap', async () => {
    const telemetry = createBackendTelemetry();
    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      maxOrgConcurrency: 2,
      maxQueuedPerOrg: 50,
      telemetry,
      scrubFn: scrubSecrets,
    });

    try {
      // Noisy org enqueues 6 jobs first
      const noisyIds: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        const res = await broker.enqueue({
          orgId: ORG_NOISY,
          projectId: PROJ_NOISY,
          project: { id: PROJ_NOISY, baseUrl: 'https://noisy.example' },
          traceId: `tr-noisy-${i}`,
        });
        noisyIds.push(res.jobId);
      }

      // Quiet org enqueues 2 jobs AFTER noisy org's burst
      const quietIds: string[] = [];
      for (let i = 0; i < 2; i += 1) {
        const res = await broker.enqueue({
          orgId: ORG_QUIET,
          projectId: PROJ_QUIET,
          project: { id: PROJ_QUIET, baseUrl: 'https://quiet.example' },
          traceId: `tr-quiet-${i}`,
        });
        quietIds.push(res.jobId);
      }

      // Claim 1 & 2: quiet org has 0 active OR 1 active vs noisy's 1; quiet MUST NOT wait behind all 6 noisy jobs!
      const c1 = await broker.claim('w-1', 30_000);
      const c2 = await broker.claim('w-2', 30_000);
      const c3 = await broker.claim('w-3', 30_000);
      const c4 = await broker.claim('w-4', 30_000);

      const claimedOrgs = [c1?.orgId, c2?.orgId, c3?.orgId, c4?.orgId];
      // Both quiet jobs AND at most 2 noisy jobs (since maxOrgConcurrency=2!) are claimed in the first 4 slots
      expect(claimedOrgs.filter((o) => o === ORG_QUIET)).toHaveLength(2);
      expect(claimedOrgs.filter((o) => o === ORG_NOISY)).toHaveLength(2);

      // With maxOrgConcurrency=2 saturated for both orgs, a 5th concurrent claim returns null instead of overflowing noisy org
      const c5 = await broker.claim('w-5', 30_000);
      expect(c5).toBeNull();

      // Finish one noisy job -> now noisy drops to 1 active so claim('w-5') can pick next noisy job cleanly
      await broker.complete(c1!.orgId === ORG_NOISY ? c1!.jobId : c2!.jobId, 1, {
        run: { id: 'r1', projectId: PROJ_NOISY },
      });
      const cNext = await broker.claim('w-5', 30_000);
      expect(cNext?.orgId).toBe(ORG_NOISY);
    } finally {
      await pgCluster.pool.query(`DELETE FROM audit_jobs WHERE org_id IN ($1::uuid, $2::uuid)`, [
        ORG_NOISY,
        ORG_QUIET,
      ]);
      await broker.close();
    }
  });

  it('enforces queue saturation 429 Retry-After backpressure while keeping idempotency & other tenants unblocked', async () => {
    const telemetry = createBackendTelemetry();
    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      maxOrgConcurrency: 10,
      maxQueuedPerOrg: 3,
      telemetry,
      scrubFn: scrubSecrets,
    });
    const backOrg = '00000000-0000-4000-8000-0000000000c1';
    const backProj = '00000000-0000-4000-8000-0000000000c2';
    await pgCluster.pool.query(
      `INSERT INTO organizations (id, name) VALUES ($1::uuid, 'Backpressure Org') ON CONFLICT DO NOTHING`,
      [backOrg]
    );
    await pgCluster.pool.query(
      `INSERT INTO projects (id, org_id, name, base_url, allowed_domains)
       VALUES ($1::uuid, $2::uuid, 'Back App', 'http://127.0.0.1', ARRAY['127.0.0.1']) ON CONFLICT DO NOTHING`,
      [backProj, backOrg]
    );

    const { server } = createControlServer({
      engine: {},
      broker,
      telemetry,
      env: {
        NODE_ENV: 'test',
        QAFORGE_ALLOW_PRIVATE_TARGETS: 'true',
        QAFORGE_WORKER_SECRET: WORKER_SECRET,
      },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const postJob = (body: unknown, traceId?: string) =>
        fetch(`${baseUrl}/api/jobs`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${WORKER_SECRET}`,
            'Content-Type': 'application/json',
            ...(traceId ? { 'X-Trace-Id': traceId } : {}),
          },
          body: JSON.stringify(body),
        });

      for (let i = 0; i < 3; i += 1) {
        const res = await postJob(
          {
            orgId: backOrg,
            projectId: backProj,
            idempotencyKey: `bp-key-${i}`,
            project: {
              id: backProj,
              name: 'Back App',
              baseUrl: 'http://127.0.0.1:1',
              allowedDomains: ['127.0.0.1'],
            },
          },
          `tr-bp-ok-${i}`
        );
        expect(res.status).toBe(202);
        const json = (await res.json()) as { traceId: string };
        expect(json.traceId).toBe(`tr-bp-ok-${i}`);
      }

      // Duplicate idempotent retry STILL succeeds even at queue cap (idempotency immunity!)
      const dupRes = await postJob({
        orgId: backOrg,
        projectId: backProj,
        idempotencyKey: 'bp-key-1',
        project: {
          id: backProj,
          name: 'Back App',
          baseUrl: 'http://127.0.0.1:1',
          allowedDomains: ['127.0.0.1'],
        },
      });
      expect(dupRes.status).toBe(202);
      const dupJson = (await dupRes.json()) as { deduped: boolean };
      expect(dupJson.deduped).toBe(true);

      // 4th unique enqueue for backOrg returns 429 + Retry-After
      const overflowRes = await postJob({
        orgId: backOrg,
        projectId: backProj,
        idempotencyKey: 'bp-key-overflow',
        project: {
          id: backProj,
          name: 'Back App',
          baseUrl: 'http://127.0.0.1:1',
          allowedDomains: ['127.0.0.1'],
        },
      });
      expect(overflowRes.status).toBe(429);
      expect(Number(overflowRes.headers.get('retry-after'))).toBeGreaterThan(0);

      // Keyset pagination & /api/slo + /metrics reflect telemetry & backpressure cleanly
      const listPage1 = (await fetch(`${baseUrl}/api/jobs?orgId=${backOrg}&limit=2`, {
        headers: { Authorization: `Bearer ${WORKER_SECRET}` },
      }).then((r) => r.json())) as { items: Array<{ id: string }>; nextCursor: string | null };
      expect(listPage1.items).toHaveLength(2);
      expect(listPage1.nextCursor).toBeTruthy();

      const listPage2 = (await fetch(
        `${baseUrl}/api/jobs?orgId=${backOrg}&limit=2&cursor=${encodeURIComponent(listPage1.nextCursor!)}`,
        { headers: { Authorization: `Bearer ${WORKER_SECRET}` } }
      ).then((r) => r.json())) as { items: Array<{ id: string }>; nextCursor: string | null };
      expect(listPage2.items).toHaveLength(1);
      expect(listPage2.nextCursor).toBeNull();
      const allPagedIds = new Set([...listPage1.items, ...listPage2.items].map((j) => j.id));
      expect(allPagedIds.size).toBe(3);

      const slo = (await fetch(`${baseUrl}/api/slo`, {
        headers: { Authorization: `Bearer ${WORKER_SECRET}` },
      }).then((r) => r.json())) as { counters: { backpressureRejectionsTotal: number } };
      expect(slo.counters.backpressureRejectionsTotal).toBe(1);

      const prom = await fetch(`${baseUrl}/metrics`).then((r) => r.text());
      expect(prom).toContain('qaforge_backpressure_rejections_total 1');
      expect(prom).toContain('qaforge_queue_wait_ms_p95');
    } finally {
      await pgCluster.pool.query(`DELETE FROM audit_jobs WHERE org_id = $1::uuid`, [backOrg]);
      await new Promise((r) => server.close(() => r(undefined)));
      await broker.close();
    }
  });

  it('batches N artifact inserts into 1 UNNEST query and deduplicates identical R2 objects by SHA-256', async () => {
    const telemetry = createBackendTelemetry();
    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      telemetry,
      scrubFn: scrubSecrets,
    });

    // 1. Verify recordArtifactsBatch uses 1 SQL UNNEST query for 10 artifacts (not 10 N+1 queries)
    let artifactInsertQueries = 0;
    const origQuery = broker.pool!.query.bind(broker.pool);
    const spyPoolQuery = (async (sql: unknown, params?: unknown[]) => {
      if (typeof sql === 'string' && sql.includes('INSERT INTO artifacts')) {
        artifactInsertQueries += 1;
      }
      return origQuery(sql as string, params as unknown[]);
    }) as typeof origQuery;
    broker.pool!.query = spyPoolQuery;

    try {
      const { jobId: batchJobId } = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://batch.test' },
      });
      const cBatch = await broker.claim('batch-worker', 20_000);
      expect(cBatch?.jobId).toBe(batchJobId);

      const tenArtifacts = Array.from({ length: 10 }, (_, idx) => ({
        kind: 'screenshot',
        r2Key: `runs/batch-${batchJobId}/shot-${idx}.png`,
        sha256: crypto.createHash('sha256').update(`shot-${idx}`).digest('hex'),
        bytes: 1024 + idx,
        contentType: 'image/png',
      }));
      await broker.complete(batchJobId, cBatch!.leaseVersion, {
        run: { id: `batch-${batchJobId}`, projectId: TEST_PROJECT_ID },
        artifacts: tenArtifacts,
        coldStartMs: 12,
        executionMs: 85,
      });
      expect(artifactInsertQueries).toBe(1);

      // 2. Verify content-addressed R2 deduplication skips redundant PUT across consecutive jobs
      const identicalBytes = Buffer.from('identical-webm-fixture-bytes-for-dedup-test');
      const identicalDataUrl = `data:video/webm;base64,${identicalBytes.toString('base64')}`;
      let r2PutRequests = 0;
      const countingFetch: typeof fetch = (input, init) => {
        if ((init?.method || 'GET').toUpperCase() === 'PUT') {
          r2PutRequests += 1;
        }
        return fetch(input, init);
      };

      const dedupEngine = {
        buildR2ConfigFromEnv,
        decodeDataUrlBytes,
        signR2RequestHeaders,
        createR2PresignedGetUrl,
        runPlaywrightAudit: async (proj: { id: string }) => ({
          id: `run-${crypto.randomBytes(4).toString('hex')}`,
          projectId: proj.id,
          status: 'PASSED',
          replayVideoUrl: identicalDataUrl,
          defects: [],
          scripts: [],
          startupMetrics: { warmReused: true, acquireMs: 2.1, setupCacheHit: true },
        }),
      };

      const j1 = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://dedup-1.test' },
      });
      const j2 = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://dedup-2.test' },
      });

      const doneIds = new Set<string>();
      const exec = startExecutor({
        broker,
        engine: dedupEngine,
        telemetry,
        env: { ...mockR2.envVars, QAFORGE_ALLOW_PRIVATE_TARGETS: 'true' },
        idleWaitMs: 50,
        fetchFn: countingFetch,
        onJobCompleted: (id, status) => {
          if (status === 'succeeded') doneIds.add(id);
        },
      });

      const deadline = Date.now() + 8_000;
      while (doneIds.size < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 40));
      }
      await exec.stop();

      expect(doneIds.has(j1.jobId)).toBe(true);
      expect(doneIds.has(j2.jobId)).toBe(true);
      // Only 1 R2 PUT upload performed for 2 identical artifacts!
      expect(r2PutRequests).toBe(1);
      expect(telemetry.snapshot().counters.artifactDedupHitsTotal).toBe(1);
      expect(telemetry.snapshot().counters.artifactDedupBytesSavedTotal).toBe(
        identicalBytes.byteLength
      );

      // Both jobs still own valid artifacts rows pointing to the deduplicated object
      const artCount = await pgCluster.pool.query(
        `SELECT job_id, r2_key FROM artifacts WHERE job_id = ANY($1::uuid[])`,
        [[j1.jobId, j2.jobId]]
      );
      expect(artCount.rowCount).toBe(2);
      expect(artCount.rows[0].r2_key).toBe(artCount.rows[1].r2_key);
    } finally {
      broker.pool!.query = origQuery;
      await broker.close();
    }
  }, 20_000);
});
