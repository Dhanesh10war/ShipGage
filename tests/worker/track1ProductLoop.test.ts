// @vitest-environment node
import crypto from 'node:crypto';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as engine from '../../src/engine/workerBundleEntry';
import { recordRunToAnalyticsTables } from '../../worker/analyticsRollup.mjs';
import { createPostgresBroker } from '../../worker/broker/postgresBroker.mjs';
import { createControlServer } from '../../worker/control/server.mjs';
import { startExecutor } from '../../worker/executor/main.mjs';
import {
  formatPullRequestCommentMarkdown,
  publishGitHubCheckRun,
} from '../../worker/githubWebhook.mjs';
import { reserveOrgComputeUnits } from '../../worker/metering.mjs';
import { startEphemeralPostgres } from '../../scripts/lib/testInfra.mjs';

const WORKER_SECRET = 'track1-test-secret';

describe('Track 1: Auto-Fix Synthesis, COVERAGE_INCOMPLETE & Billing/Disposition Loops', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;
  const ORG_T1 = '00000000-0000-4000-8000-000000000d01';
  const PROJ_T1 = '00000000-0000-4000-8000-000000000d02';

  beforeAll(async () => {
    pgCluster = await startEphemeralPostgres();
    await pgCluster.pool.query(
      `INSERT INTO organizations (id, name) VALUES ($1::uuid, 'Track1 Org') ON CONFLICT DO NOTHING`,
      [ORG_T1]
    );
    await pgCluster.pool.query(
      `INSERT INTO projects (id, org_id, name, base_url, allowed_domains)
       VALUES ($1::uuid, $2::uuid, 'Track1 App', 'https://track1.example', ARRAY['track1.example'])
       ON CONFLICT DO NOTHING`,
      [PROJ_T1, ORG_T1]
    );
  }, 30_000);

  afterAll(async () => {
    await pgCluster?.stop();
  }, 20_000);

  it('auto-synthesizes deterministic Fix Proposals on failing PR runs inside executor', async () => {
    const sampleComponent = [
      'export function Toolbar({ onSave }: { onSave: () => void }) {',
      '  return (',
      '    <div>',
      '      <button id="save-toolbar" type="button" onClick={onSave}></button>',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n');

    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      scrubFn: engine.scrubSecrets,
    });

    const mockEngine = {
      ...engine,
      isFeatureEnabled: (flag: string) =>
        flag === 'FF_DISTRIBUTED' || flag === 'FF_FIX_PATCHES' || flag === 'FF_ENGINE_V2',
      runPlaywrightAudit: async (proj: { id: string; name: string; baseUrl: string }) => ({
        id: 'run-autofix-1',
        projectId: proj.id,
        projectName: proj.name,
        targetUrl: proj.baseUrl,
        triggerType: 'CI_PULL_REQUEST',
        environment: 'pr',
        status: 'FAILED',
        executionMode: 'playwright-chromium',
        pagesCrawledCount: 1,
        actionsExecutedCount: 1,
        defectsCount: 1,
        intermittentWarningsCount: 0,
        durationMs: 180,
        crawlNodes: [{ url: `${proj.baseUrl}/`, pathname: '/' }],
        steps: [],
        defects: [
          {
            id: 'def-autofix-1',
            testRunId: 'run-autofix-1',
            type: 'A11yViolation',
            prdType: 'A11Y_VIOLATION',
            severity: 'MEDIUM',
            verificationStatus: 'VERIFIED_DEFECT',
            reproductionCount: 2,
            reproducedSuccessfully: true,
            errorMessage: 'Interactive <button> is missing an accessible name.',
            pageUrl: `${proj.baseUrl}/`,
            failingLocator: "page.locator('button').first()",
            rootCause: {
              category: 'Missing Accessible Name',
              suspectedCause: 'Icon button lacks aria-label',
              suggestedFix: 'Add aria-label="Action" to button.',
              confidenceScore: 95,
              resolvedFrames: [{ file: 'src/components/Toolbar.tsx', line: 4, column: 7 }],
            },
            reproductionSteps: [],
            snapshots: [],
            createdAt: new Date().toISOString(),
          },
        ],
        scripts: [],
        logs: [],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      }),
    };

    const executor = startExecutor({
      broker,
      engine: mockEngine,
      workerId: 'track1-exec-1',
      idleWaitMs: 20,
      reuseBrowserPool: false,
      env: {
        NODE_ENV: 'test',
        QAFORGE_FF_DISTRIBUTED: 'true',
        QAFORGE_FF_FIX_PATCHES: 'true',
      },
    });

    try {
      const { jobId } = await broker.enqueue({
        orgId: ORG_T1,
        projectId: PROJ_T1,
        project: { id: PROJ_T1, orgId: ORG_T1, name: 'Track1', baseUrl: 'https://track1.example' },
        triggerType: 'CI_PULL_REQUEST',
        options: {
          headSha: 'abc1234',
          prHeadBranch: 'feat/toolbar',
          sourceFiles: { 'src/components/Toolbar.tsx': sampleComponent },
        },
      });

      const deadline = Date.now() + 10_000;
      let doneJob = null;
      while (Date.now() < deadline) {
        const j = await broker.getJob(jobId);
        if (j?.status === 'succeeded') {
          doneJob = j;
          break;
        }
        await new Promise((r) => setTimeout(r, 30));
      }

      expect(doneJob?.run?.defects?.[0]?.fixProposal).toBeDefined();
      expect(doneJob?.run?.defects?.[0]?.fixProposal?.templateId).toBe('missingAccessibleName');
      expect(doneJob?.run?.defects?.[0]?.fixProposal?.diff).toContain('aria-label=');

      const propRows = await pgCluster.pool.query(
        `SELECT template_id, apply_check, base_branch FROM fix_proposals WHERE project_id = $1::uuid`,
        [PROJ_T1]
      );
      expect(propRows.rows).toHaveLength(1);
      expect(propRows.rows[0].template_id).toBe('missingAccessibleName');
      expect(propRows.rows[0].apply_check).toBe('passed');
    } finally {
      await executor.stop();
      await broker.close();
    }
  });

  it('marks blocked-only Chromium runs as COVERAGE_INCOMPLETE, keeps MTTR open, and posts neutral Check Run', async () => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html>
<html lang="en">
  <head><title>Blocked Iframe Healthy Host</title></head>
  <body>
    <main>
      <h1>Main View Healthy</h1>
      <iframe title="Private metadata" src="http://169.254.169.254/latest/meta-data/"></iframe>
    </main>
  </body>
</html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const run = await engine.runPlaywrightAudit(
        {
          id: PROJ_T1,
          name: 'Blocked Gap App',
          baseUrl: `http://127.0.0.1:${port}/`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        {
          maxPages: 1,
          maxActionsPerPage: 0,
          recordVideo: false,
          captureScreenshots: false,
          enableEngineV2: true,
          allowPrivateTargets: true,
        }
      );

      expect(run.defectsCount).toBe(0);
      expect(run.coverageGaps?.some((g) => g.type === 'ssrf_blocked_iframe')).toBe(true);
      expect(run.status).toBe('COVERAGE_INCOMPLETE');

      // Ensure open defect_signatures are NOT closed by COVERAGE_INCOMPLETE runs
      await pgCluster.pool.query(
        `INSERT INTO defect_signatures (signature, project_id, vector, route_key, normalized_message, consecutive_clean_runs)
         VALUES ('sig-open-incomplete-test', $1::uuid, 'Console', '/', 'Error', 1)
         ON CONFLICT (signature) DO UPDATE SET consecutive_clean_runs = 1, resolved_at = NULL`,
        [PROJ_T1]
      );
      await recordRunToAnalyticsTables(pgCluster.pool, {
        projectId: PROJ_T1,
        run,
        engine,
      });
      const sigRow = await pgCluster.pool.query(
        `SELECT consecutive_clean_runs, resolved_at FROM defect_signatures WHERE signature = 'sig-open-incomplete-test'`
      );
      expect(Number(sigRow.rows[0].consecutive_clean_runs)).toBe(1);
      expect(sigRow.rows[0].resolved_at).toBeNull();

      // Check GitHub Check Run conclusion ('neutral') & PR Markdown ('INCOMPLETE COVERAGE')
      const md = formatPullRequestCommentMarkdown({ run, targetUrl: run.targetUrl });
      expect(md).toContain('INCOMPLETE COVERAGE');
      expect(md).toContain('ssrf_blocked_iframe');

      let postedBody: Record<string, unknown> = {};
      const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        postedBody = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify({ html_url: 'https://github.com/check/1' }), {
          status: 201,
        });
      });
      const chk = await publishGitHubCheckRun({
        repo: 'acme/web',
        headSha: 'abc999',
        run,
        token: 'ghs_test',
        fetchFn: mockFetch as unknown as typeof fetch,
      });
      expect(chk.published).toBe(true);
      expect(postedBody.conclusion).toBe('neutral');
    } finally {
      server.close();
    }
  }, 45_000);

  it('serves live Compute-Unit billing status with reserved units and supports first-run disposition upsert', async () => {
    await pgCluster.pool.query(
      `INSERT INTO org_usage_quotas (org_id, plan_tier, monthly_run_limit, runs_used_current_month, reserved_units_current_month)
       VALUES ($1::uuid, 'growth', 2000, 12, 0)
       ON CONFLICT (org_id) DO UPDATE SET plan_tier = 'growth', monthly_run_limit = 2000, runs_used_current_month = 12, reserved_units_current_month = 0`,
      [ORG_T1]
    );
    await reserveOrgComputeUnits(pgCluster.pool, {
      orgId: ORG_T1,
      jobId: 'billing-status-inflight-1',
      estimatedUnits: 3,
    });

    const control = createControlServer({
      engine,
      pool: pgCluster.pool,
      env: { NODE_ENV: 'test', QAFORGE_WORKER_SECRET: WORKER_SECRET },
    });
    await new Promise<void>((resolve) => control.server.listen(0, '127.0.0.1', () => resolve()));
    const addr = control.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const billRes = await fetch(`${base}/billing/status?orgId=${encodeURIComponent(ORG_T1)}`, {
        headers: { Authorization: `Bearer ${WORKER_SECRET}` },
      });
      expect(billRes.status).toBe(200);
      const billJson = (await billRes.json()) as {
        planTier: string;
        runsUsedCurrentMonth: number;
        reservedUnitsCurrentMonth: number;
        monthlyRunLimit: number;
        meteringUnit: string;
      };
      expect(billJson.planTier).toBe('growth');
      expect(billJson.runsUsedCurrentMonth).toBe(12);
      expect(billJson.reservedUnitsCurrentMonth).toBe(3);
      expect(billJson.meteringUnit).toBe('compute_units');

      // First-run defect disposition upsert creates defect_signatures row directly
      const freshSig = crypto.randomBytes(16).toString('hex');
      const dispRes = await fetch(`${base}/api/defects/disposition`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${WORKER_SECRET}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: PROJ_T1,
          signature: freshSig,
          disposition: 'false_positive',
          vector: 'Console',
          routeKey: '/pricing',
          normalizedMessage: 'Harmless hydration warning',
        }),
      });
      expect(dispRes.status).toBe(200);
      const row = await pgCluster.pool.query(
        `SELECT disposition, route_key FROM defect_signatures WHERE signature = $1`,
        [freshSig]
      );
      expect(row.rows[0]?.disposition).toBe('false_positive');
      expect(row.rows[0]?.route_key).toBe('/pricing');
    } finally {
      control.server.close();
    }
  });
});
