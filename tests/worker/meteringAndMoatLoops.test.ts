// @vitest-environment node
import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadApprovedBaselinesForProjectSql } from '../../src/engine/baselineStore';
import { computeDefectSignature } from '../../src/engine/defectSignature';
import * as engine from '../../src/engine/workerBundleEntry';
import { createPostgresBroker } from '../../worker/broker/postgresBroker.mjs';
import { createControlServer } from '../../worker/control/server.mjs';
import { startExecutor } from '../../worker/executor/main.mjs';
import {
  applyPlanExecutionGuardrails,
  calculateActualComputeUnits,
  estimateAuditComputeUnits,
  releaseOrgComputeUnits,
  reserveOrgComputeUnits,
  settleOrgComputeUnits,
} from '../../worker/metering.mjs';
import { startEphemeralPostgres, startMockR2Server } from '../../scripts/lib/testInfra.mjs';

const WORKER_SECRET = 'metering-moat-test-secret';
const GH_WEBHOOK_SECRET = 'gh-webhook-secret-path-a';

function encodeSolidPngDataUrl(r: number, g: number, b: number, width = 8, height = 8): string {
  const bytesPerRow = 1 + width * 4;
  const raw = Buffer.alloc(bytesPerRow * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * bytesPerRow;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const p = rowStart + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = 255;
    }
  }
  return encodeRawRgbaToPngDataUrl(width, height, raw);
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRawRgbaToPngDataUrl(width: number, height: number, rawFiltered: Buffer): string {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(rawFiltered);
  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function waitFor<T>(fn: () => Promise<T | null | false>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe('Path A: Unified Compute-Unit Metering, Quota Hardening & Moat Loops', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;
  let mockR2: Awaited<ReturnType<typeof startMockR2Server>>;

  const ORG_METER = '00000000-0000-4000-8000-000000000c01';
  const PROJ_METER = '00000000-0000-4000-8000-000000000c02';
  const ORG_CAP = '00000000-0000-4000-8000-000000000c11';
  const PROJ_CAP = '00000000-0000-4000-8000-000000000c12';
  const ORG_MOAT = '00000000-0000-4000-8000-000000000c21';
  const PROJ_MOAT = '00000000-0000-4000-8000-000000000c22';

  beforeAll(async () => {
    [pgCluster, mockR2] = await Promise.all([startEphemeralPostgres(), startMockR2Server()]);
    await pgCluster.pool.query(
      `INSERT INTO organizations (id, name)
       VALUES
         ($1::uuid, 'Meter Org'),
         ($2::uuid, 'Capped Org'),
         ($3::uuid, 'Moat Loop Org')
       ON CONFLICT DO NOTHING`,
      [ORG_METER, ORG_CAP, ORG_MOAT]
    );
    await pgCluster.pool.query(
      `INSERT INTO projects (id, org_id, name, base_url, allowed_domains, github_repo)
       VALUES
         ($1::uuid, $2::uuid, 'Meter App', 'https://meter.example', ARRAY['meter.example'], 'acme/meter-web'),
         ($3::uuid, $4::uuid, 'Cap App', 'https://cap.example', ARRAY['cap.example'], 'acme/cap-web'),
         ($5::uuid, $6::uuid, 'Moat App', 'https://moat.example', ARRAY['moat.example'], 'acme/moat-web')
       ON CONFLICT DO NOTHING`,
      [PROJ_METER, ORG_METER, PROJ_CAP, ORG_CAP, PROJ_MOAT, ORG_MOAT]
    );
  }, 30_000);

  afterAll(async () => {
    await Promise.all([pgCluster?.stop(), mockR2?.stop()]);
  }, 20_000);

  it('computes accurate Compute Units and applies starter tier execution guardrails', () => {
    const fast = estimateAuditComputeUnits({
      maxPages: 3,
      viewports: [{ width: 1366, height: 900 }],
      recordVideo: false,
    });
    expect(fast.estimatedUnits).toBe(1);

    const heavy = estimateAuditComputeUnits({
      maxPages: 15,
      viewports: [
        { width: 1366, height: 900 },
        { width: 390, height: 844 },
      ],
      recordVideo: true,
    });
    // 1 base + ceil((15-5)/5)=2 + 1 extra viewport + 1 video = 5 CUs
    expect(heavy.estimatedUnits).toBe(5);

    expect(
      calculateActualComputeUnits({
        pagesCrawledCount: 10,
        replayVideoUrl: 'https://r2/vid.webm',
        defects: [{ geminiVisionReport: 'broken layout' }, { geminiVisionReport: undefined }],
      })
    ).toBe(4); // 1 base + 1 extra page tier + 1 video + 1 vision

    const starterGuarded = applyPlanExecutionGuardrails(
      'starter',
      { maxPages: 15, recordVideo: true },
      { NODE_ENV: 'production' }
    );
    expect(starterGuarded.maxPages).toBe(5);
    expect(starterGuarded.recordVideo).toBe(false);

    const growthUntouched = applyPlanExecutionGuardrails(
      'growth',
      { maxPages: 15, recordVideo: true },
      { NODE_ENV: 'production' }
    );
    expect(growthUntouched.maxPages).toBe(15);
    expect(growthUntouched.recordVideo).toBe(true);
  });

  it('enforces idempotent reserve/settle/release in Postgres usage_ledger and free-org Sybil index', async () => {
    await pgCluster.pool.query(
      `INSERT INTO org_usage_quotas (org_id, plan_tier, monthly_run_limit, runs_used_current_month, reserved_units_current_month)
       VALUES ($1::uuid, 'starter', 5, 0, 0)
       ON CONFLICT (org_id) DO UPDATE SET monthly_run_limit = 5, runs_used_current_month = 0, reserved_units_current_month = 0`,
      [ORG_METER]
    );

    // Reserve 2 CUs idempotently for job-1
    const r1 = await reserveOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-idem-1',
      estimatedUnits: 2,
    });
    expect(r1.allowed).toBe(true);
    expect(r1.reservedTotal).toBe(2);

    // Duplicate call for same jobId must be a no-op (never double-reserve)
    const r1Dup = await reserveOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-idem-1',
      estimatedUnits: 2,
    });
    expect(r1Dup.allowed).toBe(true);
    expect(r1Dup.deduped).toBe(true);
    expect(r1Dup.reservedTotal).toBe(2);

    // Attempting 4 more CUs when 2/5 reserved fails cleanly
    const over = await reserveOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-over-limit',
      estimatedUnits: 4,
    });
    expect(over.allowed).toBe(false);

    // Settle job-idem-1 with 3 actual CUs (releases 2 reserved, adds 3 settled)
    const s1 = await settleOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-idem-1',
      actualUnits: 3,
    });
    expect(s1.settled).toBe(true);
    expect(s1.runsUsed).toBe(3);
    expect(s1.reservedTotal).toBe(0);

    // Duplicate settle is idempotent
    const s1Dup = await settleOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-idem-1',
      actualUnits: 3,
    });
    expect(s1Dup.alreadyClosed).toBe(true);

    // Reserve 2 remaining CUs and release them (e.g. backpressure / cancel)
    const r2 = await reserveOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-release-1',
      estimatedUnits: 2,
    });
    expect(r2.allowed).toBe(true);
    const rel = await releaseOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_METER,
      jobId: 'job-release-1',
      reason: 'cancelled',
    });
    expect(rel.released).toBe(true);
    expect(rel.releasedUnits).toBe(2);

    // Free-org Sybil protection: at most 1 active free-tier org per owner_user_id
    const ownerId = crypto.randomUUID();
    const freeOrg1 = crypto.randomUUID();
    const freeOrg2 = crypto.randomUUID();
    await pgCluster.pool.query(
      `INSERT INTO organizations (id, name, owner_user_id, is_free_tier) VALUES ($1::uuid, 'Free 1', $2::uuid, TRUE)`,
      [freeOrg1, ownerId]
    );
    await expect(
      pgCluster.pool.query(
        `INSERT INTO organizations (id, name, owner_user_id, is_free_tier) VALUES ($1::uuid, 'Free 2', $2::uuid, TRUE)`,
        [freeOrg2, ownerId]
      )
    ).rejects.toThrow(/duplicate key|idx_organizations_one_free_org_per_owner/i);

    // Upgrading the first org frees the slot for a new starter org
    await pgCluster.pool.query(
      `UPDATE organizations SET is_free_tier = FALSE WHERE id = $1::uuid`,
      [freeOrg1]
    );
    await pgCluster.pool.query(
      `INSERT INTO organizations (id, name, owner_user_id, is_free_tier) VALUES ($1::uuid, 'Free 2', $2::uuid, TRUE)`,
      [freeOrg2, ownerId]
    );
  });

  it('closes quota bypasses (/audit/stream, /replay-defect, /webhooks/github, backpressure release) and fails closed on DB error', async () => {
    await pgCluster.pool.query(
      `INSERT INTO org_usage_quotas (org_id, plan_tier, monthly_run_limit, runs_used_current_month, reserved_units_current_month)
       VALUES ($1::uuid, 'starter', 1, 1, 0)
       ON CONFLICT (org_id) DO UPDATE SET monthly_run_limit = 1, runs_used_current_month = 1, reserved_units_current_month = 0`,
      [ORG_CAP]
    );

    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      maxQueuedPerOrg: 1,
      telemetry: undefined,
      scrubFn: engine.scrubSecrets,
    });

    const control = createControlServer({
      engine: {
        ...engine,
        runPlaywrightAudit: async (proj: { id: string; name: string; baseUrl: string }) => ({
          id: 'run-mock',
          projectId: proj.id,
          projectName: proj.name,
          targetUrl: proj.baseUrl,
          status: 'PASSED',
          pagesCrawledCount: 1,
          defectsCount: 0,
          defects: [],
          scripts: [],
          logs: [],
        }),
        replaySingleDefect: async () => ({ reproduced: true, durationMs: 25, message: 'ok' }),
      },
      broker,
      pool: pgCluster.pool,
      env: {
        NODE_ENV: 'test',
        QAFORGE_WORKER_SECRET: WORKER_SECRET,
        QAFORGE_GITHUB_WEBHOOK_SECRET: GH_WEBHOOK_SECRET,
        QAFORGE_FF_DISTRIBUTED: 'true',
      },
    });

    await new Promise<void>((resolve) => control.server.listen(0, '127.0.0.1', () => resolve()));
    const addr = control.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Over-quota /audit/stream MUST be rejected with 429 (was previously unguarded)
      const streamDenied = await fetch(`${base}/audit/stream`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: ORG_CAP,
          project: { id: PROJ_CAP, orgId: ORG_CAP, name: 'Cap', baseUrl: 'https://cap.example' },
        }),
      });
      expect(streamDenied.status).toBe(429);

      // 2. Over-quota /replay-defect MUST be rejected with 429 (was previously unguarded)
      const replayDenied = await fetch(`${base}/replay-defect`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: ORG_CAP,
          project: { id: PROJ_CAP, orgId: ORG_CAP, name: 'Cap', baseUrl: 'https://cap.example' },
          defect: { id: 'd1', type: 'Console', reproductionSteps: [] },
        }),
      });
      expect(replayDenied.status).toBe(429);

      // 3. Over-quota GitHub pull_request webhook MUST be rejected with 429 (and resolved via repo slug)
      const prBody = Buffer.from(
        JSON.stringify({
          action: 'opened',
          repository: { full_name: 'acme/cap-web' },
          pull_request: {
            number: 99,
            head: { sha: 'deadbeef001' },
            body: 'Preview: https://cap.example/pr-99',
          },
        })
      );
      const prSig =
        'sha256=' + crypto.createHmac('sha256', GH_WEBHOOK_SECRET).update(prBody).digest('hex');
      const hookDenied = await fetch(`${base}/webhooks/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'pull_request',
          'X-Hub-Signature-256': prSig,
        },
        body: prBody,
      });
      expect(hookDenied.status).toBe(429);

      // 4. Grant quota and verify backpressured 2nd enqueue releases its CU reservation cleanly
      await pgCluster.pool.query(
        `UPDATE org_usage_quotas SET monthly_run_limit = 50, runs_used_current_month = 0, reserved_units_current_month = 0 WHERE org_id = $1::uuid`,
        [ORG_CAP]
      );
      const job1 = await fetch(`${base}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: ORG_CAP,
          projectId: PROJ_CAP,
          project: { id: PROJ_CAP, orgId: ORG_CAP, name: 'Cap', baseUrl: 'https://cap.example' },
          options: { maxPages: 1, recordVideo: false },
          idempotencyKey: 'cap-idem-1',
        }),
      });
      expect(job1.status).toBe(202);

      // Second job hits maxQueuedPerOrg=1 -> 429 backpressure; reserved units must remain 1 (released!)
      const job2 = await fetch(`${base}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: ORG_CAP,
          projectId: PROJ_CAP,
          project: { id: PROJ_CAP, orgId: ORG_CAP, name: 'Cap', baseUrl: 'https://cap.example' },
          options: { maxPages: 1, recordVideo: false },
        }),
      });
      expect(job2.status).toBe(429);

      // Idempotent retry of cap-idem-1 short-circuits without charging extra quota
      const job1Retry = await fetch(`${base}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: ORG_CAP,
          projectId: PROJ_CAP,
          project: { id: PROJ_CAP, orgId: ORG_CAP, name: 'Cap', baseUrl: 'https://cap.example' },
          options: { maxPages: 1, recordVideo: false },
          idempotencyKey: 'cap-idem-1',
        }),
      });
      expect(job1Retry.status).toBe(202);
      const retryJson = (await job1Retry.json()) as { deduped: boolean };
      expect(retryJson.deduped).toBe(true);

      const quotaRow = await pgCluster.pool.query(
        `SELECT runs_used_current_month, reserved_units_current_month FROM org_usage_quotas WHERE org_id = $1::uuid`,
        [ORG_CAP]
      );
      expect(Number(quotaRow.rows[0].reserved_units_current_month)).toBe(1);

      // 5. Async PR webhook enqueues via broker cleanly returning 202 when quota & repo match
      await pgCluster.pool.query(
        `UPDATE audit_jobs SET status = 'succeeded' WHERE org_id = $1::uuid`,
        [ORG_CAP]
      );
      const hookQueued = await fetch(`${base}/webhooks/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'pull_request',
          'X-Hub-Signature-256': prSig,
        },
        body: prBody,
      });
      expect(hookQueued.status).toBe(202);
      const hookQueuedJson = (await hookQueued.json()) as { queued: boolean; jobId: string };
      expect(hookQueuedJson.queued).toBe(true);
      expect(hookQueuedJson.jobId).toBeTruthy();

      // 6. Fail-closed verification when DB quota store errors
      const brokenControl = createControlServer({
        engine,
        pool: {
          async query() {
            throw new Error('PG_CONNECTION_LOST');
          },
        },
        env: { NODE_ENV: 'test', QAFORGE_WORKER_SECRET: WORKER_SECRET },
      });
      await new Promise<void>((resolve) =>
        brokenControl.server.listen(0, '127.0.0.1', () => resolve())
      );
      const bAddr = brokenControl.server.address();
      const bPort = typeof bAddr === 'object' && bAddr ? bAddr.port : 0;
      try {
        const failClosedRes = await fetch(`http://127.0.0.1:${bPort}/audit/stream`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId: ORG_CAP,
            project: { id: PROJ_CAP, name: 'Down', baseUrl: 'https://cap.example' },
          }),
        });
        expect(failClosedRes.status).toBe(503);
      } finally {
        brokenControl.server.close();
      }
    } finally {
      await pgCluster.pool
        .query(
          `UPDATE audit_jobs SET status = 'cancelled' WHERE org_id = $1::uuid AND status = 'queued'`,
          [ORG_CAP]
        )
        .catch(() => {});
      control.server.close();
      await broker.close();
    }
  });

  it('activates closed-loop flake stats, locked visual baselines (candidate -> approved -> regression), and disposition suppressions inside executor', async () => {
    const sigTarget = computeDefectSignature({
      projectId: PROJ_MOAT,
      vector: 'Console',
      routeKey: '/checkout',
      message: 'Uncaught ReferenceError: analyticsPixel is not defined',
    }).signature;

    // Seed high-flake route_stats for `/checkout`
    await pgCluster.pool.query(
      `INSERT INTO route_stats (project_id, route_key, day, runs, failures, replay_flips)
       VALUES ($1::uuid, '/checkout', CURRENT_DATE, 20, 9, 8)
       ON CONFLICT (project_id, route_key, day) DO UPDATE SET runs = 20, failures = 9, replay_flips = 8`,
      [PROJ_MOAT]
    );
    const { fetchRouteStatsForProject } = await import('../../worker/analyticsRollup.mjs');
    const directStats = await fetchRouteStatsForProject(pgCluster.pool, PROJ_MOAT);
    expect(directStats['/checkout']?.replayFlips).toBe(8);

    const redPng = encodeSolidPngDataUrl(220, 20, 20);
    const bluePng = encodeSolidPngDataUrl(20, 40, 220);

    type CapturedAuditOpts = NonNullable<Parameters<typeof engine.runPlaywrightAudit>[1]>;
    const capturedCalls: Array<{ options: CapturedAuditOpts; runNumber: number }> = [];
    let simulatedRun = 0;

    const fakeEngine = {
      ...engine,
      isFeatureEnabled: (flag: string) =>
        flag === 'FF_ENGINE_V2' || flag === 'FF_ANALYTICS' || flag === 'FF_DISTRIBUTED',
      buildR2ConfigFromEnv: () => engine.buildR2ConfigFromEnv(mockR2.envVars),
      runPlaywrightAudit: async (
        proj: { id: string; name: string; baseUrl: string },
        opts: CapturedAuditOpts = {}
      ) => {
        simulatedRun += 1;
        capturedCalls.push({ options: opts, runNumber: simulatedRun });

        const screenshotNow = simulatedRun <= 2 ? redPng : bluePng;
        const approved = opts.approvedBaselinesByKey?.['/checkout::1366x900::chromium'] ?? null;
        const evalRes = engine.evaluateAgainstLockedBaseline({
          projectId: proj.id,
          routeKey: '/checkout',
          viewport: '1366x900',
          browser: 'chromium',
          screenshotDataUrl: screenshotNow,
          approvedBaseline: approved,
          sourceJobId: opts.jobId,
        });

        const defects = [];
        const suppressedSet = new Set(opts.suppressedSignatures || []);
        if (evalRes.outcome === 'regression') {
          defects.push({
            id: `def-vis-${simulatedRun}`,
            testRunId: `run-moat-${simulatedRun}`,
            type: 'VisualOverlap',
            prdType: 'VISUAL_REGRESSION',
            severity: 'HIGH',
            verificationStatus: 'VERIFIED_DEFECT',
            reproductionCount: 3,
            reproducedSuccessfully: true,
            errorMessage: 'Locked visual baseline drift on /checkout at 1366x900',
            pageUrl: `${proj.baseUrl}/checkout`,
            failingLocator: 'route:/checkout',
            signatureHash: `vis-${simulatedRun}`,
            routeKey: '/checkout',
            reproductionSteps: [],
            snapshots: [],
            createdAt: new Date().toISOString(),
          });
        }

        // Emit a noisy defect on run 1 & run 2, suppressed on run 2 after human triage
        defects.push({
          id: `def-noise-${simulatedRun}`,
          testRunId: `run-moat-${simulatedRun}`,
          type: 'Console',
          prdType: 'CONSOLE_ERROR',
          severity: 'MEDIUM',
          verificationStatus: suppressedSet.has(sigTarget)
            ? 'INTERMITTENT_WARNING'
            : 'VERIFIED_DEFECT',
          suppressedByPolicy: suppressedSet.has(sigTarget),
          reproductionCount: 2,
          reproducedSuccessfully: true,
          errorMessage: 'Uncaught ReferenceError: analyticsPixel is not defined',
          pageUrl: `${proj.baseUrl}/checkout`,
          failingLocator: 'page.goto',
          signatureHash: sigTarget,
          routeKey: '/checkout',
          reproductionSteps: [],
          snapshots: [],
          createdAt: new Date().toISOString(),
        });

        const activeVerifiedCount = defects.filter(
          (d) => d.verificationStatus === 'VERIFIED_DEFECT' && !d.suppressedByPolicy
        ).length;

        return {
          id: `run-moat-${simulatedRun}`,
          projectId: proj.id,
          projectName: proj.name,
          targetUrl: proj.baseUrl,
          triggerType: 'MANUAL',
          status: activeVerifiedCount > 0 ? 'FAILED' : 'PASSED',
          executionMode: 'playwright-chromium',
          pagesCrawledCount: 1,
          actionsExecutedCount: 1,
          defectsCount: activeVerifiedCount,
          intermittentWarningsCount: defects.length - activeVerifiedCount,
          durationMs: 50,
          crawlNodes: [{ url: `${proj.baseUrl}/checkout`, pathname: '/checkout' }],
          steps: [],
          defects,
          scripts: [],
          candidateBaselines: evalRes.candidate ? [evalRes.candidate] : undefined,
          logs: [],
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        };
      },
    };

    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      scrubFn: engine.scrubSecrets,
    });
    const control = createControlServer({
      engine: fakeEngine,
      broker,
      pool: pgCluster.pool,
      env: {
        NODE_ENV: 'test',
        QAFORGE_WORKER_SECRET: WORKER_SECRET,
        QAFORGE_FF_DISTRIBUTED: 'true',
        QAFORGE_FF_ENGINE_V2: 'true',
        QAFORGE_FF_ANALYTICS: 'true',
        ...mockR2.envVars,
      },
    });
    await new Promise<void>((resolve) => control.server.listen(0, '127.0.0.1', () => resolve()));
    const cAddr = control.server.address();
    const cPort = typeof cAddr === 'object' && cAddr ? cAddr.port : 0;
    const base = `http://127.0.0.1:${cPort}`;

    const executor = startExecutor({
      broker,
      engine: fakeEngine,
      workerId: 'moat-exec-1',
      leaseMs: 10_000,
      heartbeatIntervalMs: 1_000,
      idleWaitMs: 25,
      reuseBrowserPool: false,
      env: {
        NODE_ENV: 'test',
        QAFORGE_FF_DISTRIBUTED: 'true',
        QAFORGE_FF_ENGINE_V2: 'true',
        QAFORGE_FF_ANALYTICS: 'true',
        ...mockR2.envVars,
      },
    });

    try {
      // Run 1: populates defect_signature, stores candidate visual baseline in R2 + Postgres, receives routeStatsByRoute
      const job1 = await broker.enqueue({
        orgId: ORG_MOAT,
        projectId: PROJ_MOAT,
        project: { id: PROJ_MOAT, orgId: ORG_MOAT, name: 'Moat', baseUrl: 'https://moat.example' },
        options: { enableEngineV2: true, recordVideo: false },
      });

      const done1 = await waitFor(async () => {
        const j = await broker.getJob(job1.jobId);
        return j?.status === 'succeeded' ? j : null;
      });
      expect(done1.run?.defectsCount).toBe(1);
      expect(capturedCalls[0].options).toMatchObject({
        routeStatsByRoute: { '/checkout': { replayFlips: 8 } },
      });

      // Verify candidate baseline was persisted to Postgres & uploaded to R2
      const candRows = await pgCluster.pool.query(
        `SELECT status, r2_key, sha256 FROM visual_baselines WHERE project_id = $1::uuid AND route_key = '/checkout'`,
        [PROJ_MOAT]
      );
      expect(candRows.rows).toHaveLength(1);
      expect(candRows.rows[0].status).toBe('candidate');
      expect(mockR2.objects.has(String(candRows.rows[0].r2_key))).toBe(true);

      // Approve the baseline via Control Plane API
      const approveRes = await fetch(`${base}/api/baselines/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: PROJ_MOAT,
          routeKey: '/checkout',
          viewport: '1366x900',
          browser: 'chromium',
          sha256: candRows.rows[0].sha256,
        }),
      });
      expect(approveRes.status).toBe(200);
      const approved = await loadApprovedBaselinesForProjectSql(pgCluster.pool, PROJ_MOAT);
      expect(approved).toHaveLength(1);

      // Wait briefly for post-complete analytics rollup row to land, then dismiss signature via /api/defects/disposition
      await waitFor(async () => {
        const res = await pgCluster.pool.query(
          `SELECT signature FROM defect_signatures WHERE signature = $1`,
          [sigTarget]
        );
        return res.rows.length > 0;
      });
      const dispRes = await fetch(`${base}/api/defects/disposition`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: PROJ_MOAT,
          signature: sigTarget,
          disposition: 'third_party_noise',
          note: 'Known analytics tag failure blocked by uBlock',
        }),
      });
      expect(dispRes.status).toBe(200);

      // Run 2 (same red image): approved baseline hydrated from R2 matches cleanly AND noise is suppressed -> PASSED!
      const job2 = await broker.enqueue({
        orgId: ORG_MOAT,
        projectId: PROJ_MOAT,
        project: { id: PROJ_MOAT, orgId: ORG_MOAT, name: 'Moat', baseUrl: 'https://moat.example' },
        options: { enableEngineV2: true, recordVideo: false },
      });
      const done2 = await waitFor(async () => {
        const j = await broker.getJob(job2.jobId);
        return j?.status === 'succeeded' ? j : null;
      });
      expect(capturedCalls[1].options.suppressedSignatures).toContain(sigTarget);
      expect(
        capturedCalls[1].options.approvedBaselinesByKey?.['/checkout::1366x900::chromium']
          ?.screenshotDataUrl
      ).toBeTruthy();
      expect(done2.run?.status).toBe('PASSED');
      expect(done2.run?.defectsCount).toBe(0);

      // Run 3 (blue shifted image): locked approved baseline catches visual regression!
      const job3 = await broker.enqueue({
        orgId: ORG_MOAT,
        projectId: PROJ_MOAT,
        project: { id: PROJ_MOAT, orgId: ORG_MOAT, name: 'Moat', baseUrl: 'https://moat.example' },
        options: { enableEngineV2: true, recordVideo: false },
      });
      const done3 = await waitFor(async () => {
        const j = await broker.getJob(job3.jobId);
        return j?.status === 'succeeded' ? j : null;
      });
      expect(done3.run?.status).toBe('FAILED');
      expect(done3.run?.defectsCount).toBe(1);
      expect(done3.run?.defects?.[0]?.type).toBe('VisualOverlap');
    } finally {
      await executor.stop();
      control.server.close();
      await broker.close();
    }
  });

  it('captures candidate baselines, verifies locked baseline drift through Replay Gate, and suppresses policy defects in real Chromium', async () => {
    let shiftBanner = false;
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html>
<html>
  <head><title>Baseline Fixture</title></head>
  <body style="margin:0;background:#faf9f6;color:#111318;">
    <main style="padding:${shiftBanner ? '140px' : '24px'} 24px;">
      <h1>Checkout Readiness</h1>
      <button type="button">Continue</button>
    </main>
    <script>console.error('Expected third-party telemetry tag blocked');</script>
  </body>
</html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const project = {
        id: 'proj-real-baseline-1',
        name: 'Real Chromium Baseline Fixture',
        baseUrl: `http://127.0.0.1:${port}/`,
        allowedDomains: ['127.0.0.1'],
        destructiveActionsBlocked: true,
        createdAt: new Date().toISOString(),
      };

      // Run 1: captures candidate baseline + catches console error (unsuppressed)
      const run1 = await engine.runPlaywrightAudit(project, {
        maxPages: 1,
        maxActionsPerPage: 0,
        recordVideo: false,
        captureScreenshots: true,
        enableEngineV2: true,
        evaluateBaselines: true,
        approvedBaselinesByKey: {},
        allowPrivateTargets: true,
        viewport: { width: 800, height: 600 },
      });

      expect(run1.candidateBaselines?.length).toBeGreaterThanOrEqual(1);
      const cand = run1.candidateBaselines![0];
      expect(cand.screenshotDataUrl).toMatch(/^data:image\/png;base64,/);
      const consoleDef = run1.defects.find((d) => d.type === 'Console');
      expect(consoleDef?.signatureHash).toBeTruthy();

      // Run 2: lock Run 1 candidate as approved, suppress the console signature, and mutate layout -> VisualOverlap regression confirmed through Replay Gate while Console error is suppressed!
      shiftBanner = true;
      const run2 = await engine.runPlaywrightAudit(project, {
        maxPages: 1,
        maxActionsPerPage: 0,
        recordVideo: false,
        captureScreenshots: true,
        enableEngineV2: true,
        evaluateBaselines: true,
        suppressedSignatures: consoleDef?.signatureHash ? [consoleDef.signatureHash] : [],
        approvedBaselinesByKey: {
          [`${cand.routeKey}::${cand.viewport}::chromium`]: {
            ...cand,
            status: 'approved',
          },
        },
        allowPrivateTargets: true,
        viewport: { width: 800, height: 600 },
      });

      const suppressedConsole = run2.defects.find((d) => d.type === 'Console');
      expect(suppressedConsole?.suppressedByPolicy).toBe(true);
      expect(suppressedConsole?.verificationStatus).toBe('INTERMITTENT_WARNING');

      const visualDrift = run2.defects.find(
        (d) => d.type === 'VisualOverlap' && d.visualBaselineStatus === 'approved_diff'
      );
      expect(visualDrift?.verificationStatus).toBe('VERIFIED_DEFECT');
      expect(visualDrift?.reproductionCount).toBeGreaterThanOrEqual(2);
      expect(run2.defectsCount).toBe(1);
      expect(run2.status).toBe('FAILED');
    } finally {
      server.close();
    }
  }, 45_000);
});
