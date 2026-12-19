// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TEST_PROJECT_ID,
  getFreePort,
  startEphemeralPostgres,
} from '../../scripts/lib/testInfra.mjs';
import { upsertCandidateBaselineSql } from '../../src/engine/baselineStore';
import * as engineBundle from '../../src/engine/workerBundleEntry';
import { createPostgresBroker } from '../../worker/broker/postgresBroker.mjs';
import {
  reapPendingFixProposalReverifies,
  startLeaseReaper,
} from '../../worker/control/reaper.mjs';
import { createControlServer } from '../../worker/control/server.mjs';

describe('Wave 3 & Wave 2 Final Wiring: 15m Fix-Proposal Timeout Reaper & Baseline Approve/Reject APIs', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;

  beforeAll(async () => {
    pgCluster = await startEphemeralPostgres();
  }, 30_000);

  afterAll(async () => {
    await pgCluster?.stop();
  }, 20_000);

  it('marks pending fix_proposals older than 15 minutes as skipped while leaving recent ones pending', async () => {
    const staleDefectId = '00000000-0000-4000-8000-000000000601';
    const freshDefectId = '00000000-0000-4000-8000-000000000602';

    await pgCluster.pool.query(
      `INSERT INTO fix_proposals
         (defect_id, project_id, target_sha, strategy, template_id, diff, files, lines_changed, apply_check, reverify_status, created_at)
       VALUES
         ($1::uuid, $3::uuid, 'sha-stale', 'template', 'missingAltText', '--- a/a.tsx\n+++ b/a.tsx\n', ARRAY['a.tsx'], 2, 'passed', 'pending', NOW() - INTERVAL '20 minutes'),
         ($2::uuid, $3::uuid, 'sha-fresh', 'template', 'missingAltText', '--- a/b.tsx\n+++ b/b.tsx\n', ARRAY['b.tsx'], 2, 'passed', 'pending', NOW() - INTERVAL '1 minute')`,
      [staleDefectId, freshDefectId, TEST_PROJECT_ID]
    );

    const broker = createPostgresBroker({ pool: pgCluster.pool });
    const reaper = startLeaseReaper({ broker, fixProposalTimeoutMinutes: 15 });
    const sweepRes = await reaper.runOnce();
    reaper.stop();

    expect(sweepRes.skippedFixProposals).toBeGreaterThanOrEqual(1);

    const check = await pgCluster.pool.query(
      `SELECT defect_id, reverify_status FROM fix_proposals WHERE defect_id IN ($1::uuid, $2::uuid)`,
      [staleDefectId, freshDefectId]
    );
    const byId = new Map(check.rows.map((r) => [r.defect_id, r.reverify_status]));
    expect(byId.get(staleDefectId)).toBe('skipped');
    expect(byId.get(freshDefectId)).toBe('pending');
    expect(reapPendingFixProposalReverifies).toBeTypeOf('function');
  });

  it('approves and rejects visual baselines atomically over Control Plane HTTP routes', async () => {
    await upsertCandidateBaselineSql(pgCluster.pool, {
      projectId: TEST_PROJECT_ID,
      routeKey: '/pricing',
      viewport: '1280x800',
      browser: 'chromium',
      status: 'candidate',
      r2Key: 'baselines/p/sha-a.png',
      sha256: 'sha_candidate_a',
      masks: [],
    });
    await upsertCandidateBaselineSql(pgCluster.pool, {
      projectId: TEST_PROJECT_ID,
      routeKey: '/pricing',
      viewport: '1280x800',
      browser: 'chromium',
      status: 'candidate',
      r2Key: 'baselines/p/sha-b.png',
      sha256: 'sha_candidate_b',
      masks: [],
    });

    const { server } = createControlServer({
      engine: engineBundle,
      pool: pgCluster.pool,
      env: {
        NODE_ENV: 'test',
        QAFORGE_FF_ENGINE_V2: 'true',
        QAFORGE_WORKER_SECRET: 'test-secret-baselines',
      },
    });
    const port = await getFreePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(undefined)));
    const base = `http://127.0.0.1:${port}`;

    try {
      const approveRes = await fetch(`${base}/api/baselines/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-QAForge-Secret': 'test-secret-baselines',
        },
        body: JSON.stringify({
          projectId: TEST_PROJECT_ID,
          routeKey: '/pricing',
          viewport: '1280x800',
          browser: 'chromium',
          sha256: 'sha_candidate_a',
        }),
      });
      expect(approveRes.status).toBe(200);
      const approveBody = (await approveRes.json()) as { approved: boolean; approvedSha: string };
      expect(approveBody.approved).toBe(true);
      expect(approveBody.approvedSha).toBe('sha_candidate_a');

      const rejectRes = await fetch(`${base}/api/baselines/reject`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-QAForge-Secret': 'test-secret-baselines',
        },
        body: JSON.stringify({
          projectId: TEST_PROJECT_ID,
          routeKey: '/pricing',
          viewport: '1280x800',
          browser: 'chromium',
          sha256: 'sha_candidate_b',
        }),
      });
      expect(rejectRes.status).toBe(200);
      const rejectBody = (await rejectRes.json()) as { rejected: boolean };
      expect(rejectBody.rejected).toBe(true);

      const rows = await pgCluster.pool.query(
        `SELECT sha256, status FROM visual_baselines
         WHERE project_id = $1::uuid AND route_key = '/pricing'`,
        [TEST_PROJECT_ID]
      );
      const map = new Map(rows.rows.map((r) => [r.sha256, r.status]));
      expect(map.get('sha_candidate_a')).toBe('approved');
      expect(map.get('sha_candidate_b')).toBe('rejected');
    } finally {
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
  });
});
