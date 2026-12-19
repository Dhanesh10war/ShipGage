import assert from 'node:assert/strict';
import { createPostgresBroker } from '../worker/broker/postgresBroker.mjs';
import { startExecutor } from '../worker/executor/main.mjs';
import { TEST_ORG_ID, TEST_PROJECT_ID, startEphemeralPostgres } from './lib/testInfra.mjs';

/**
 * @param {number[]} sorted
 * @param {number} p
 */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function main() {
  const TOTAL_JOBS = 500;
  const EXECUTOR_COUNT = 5;

  const engineUrl = new URL('../dist-worker/engine.mjs', import.meta.url).href;
  const engine = await import(engineUrl);
  const pgCluster = await startEphemeralPostgres();
  const broker = createPostgresBroker({ connectionString: pgCluster.connectionString, max: 32 });

  /** @type {Record<string, { jobs: number; busyMs: number }>} */
  const execStats = {};
  for (let i = 0; i < EXECUTOR_COUNT; i += 1) {
    execStats[`load-exec-${i}`] = { jobs: 0, busyMs: 0 };
  }

  const fastLoadEngine = {
    ...engine,
    /**
     * @param {any} project
     * @param {any} opts
     */
    async runPlaywrightAudit(project, opts) {
      const workStart = Date.now();
      await new Promise((r) => setTimeout(r, 8));
      const busy = Date.now() - workStart;
      if (opts?.workerId && execStats[opts.workerId]) {
        execStats[opts.workerId].jobs += 1;
        execStats[opts.workerId].busyMs += busy;
      }
      return {
        id: `load-run-${Math.random().toString(36).slice(2, 9)}`,
        projectId: project.id,
        projectName: project.name,
        targetUrl: project.baseUrl,
        triggerType: 'MANUAL',
        status: 'PASSED',
        executionMode: 'playwright-chromium',
        pagesCrawledCount: 1,
        actionsExecutedCount: 1,
        defectsCount: 0,
        intermittentWarningsCount: 0,
        durationMs: busy,
        crawlNodes: [],
        steps: [],
        defects: [],
        scripts: [],
        logs: [],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      };
    },
  };

  // Pre-seed 500 queued jobs before starting executors so queue wait & utilization reflect full backlog
  for (let i = 0; i < TOTAL_JOBS; i += 1) {
    await broker.enqueue({
      orgId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      project: {
        id: TEST_PROJECT_ID,
        orgId: TEST_ORG_ID,
        name: `Load App ${i}`,
        baseUrl: `https://example.com/load/${i}`,
        allowedDomains: ['example.com'],
        destructiveActionsBlocked: true,
        createdAt: new Date().toISOString(),
      },
      idempotencyKey: `load-500-job-${i}`,
    });
  }

  const runStartMs = Date.now();
  const executors = Array.from({ length: EXECUTOR_COUNT }, (_, idx) => {
    const workerId = `load-exec-${idx}`;
    return startExecutor({
      workerId,
      broker,
      engine: {
        ...fastLoadEngine,
        /**
         * @param {any} project
         * @param {any} opts
         */
        runPlaywrightAudit(project, opts) {
          return fastLoadEngine.runPlaywrightAudit(project, { ...opts, workerId });
        },
      },
      env: { NODE_ENV: 'test', QAFORGE_FF_DISTRIBUTED: 'true' },
      idleWaitMs: 5,
      leaseMs: 10_000,
    });
  });

  try {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const counts = await pgCluster.pool.query(
        `SELECT count(*)::int AS done FROM audit_jobs WHERE status = 'succeeded'`
      );
      if (counts.rows[0].done >= TOTAL_JOBS) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const totalWallMs = Math.max(1, Date.now() - runStartMs);
    const metricsRes = await pgCluster.pool.query(
      `SELECT status,
              EXTRACT(EPOCH FROM (started_at - created_at)) * 1000.0 AS queue_wait_ms
       FROM audit_jobs
       WHERE idempotency_key LIKE 'load-500-job-%'`
    );
    const succeededCount = metricsRes.rows.filter((r) => r.status === 'succeeded').length;
    assert.equal(
      succeededCount,
      TOTAL_JOBS,
      `Expected ${TOTAL_JOBS} succeeded, got ${succeededCount}`
    );

    const waitTimes = metricsRes.rows
      .map((r) => Math.max(0, Number(r.queue_wait_ms || 0)))
      .sort((a, b) => a - b);
    const p50WaitMs = Math.round(percentile(waitTimes, 50) * 10) / 10;
    const p95WaitMs = Math.round(percentile(waitTimes, 95) * 10) / 10;

    const totalProcessedByExecutors = Object.values(execStats).reduce((s, e) => s + e.jobs, 0);
    assert.equal(totalProcessedByExecutors, TOTAL_JOBS, 'Every job processed exactly once');

    const executorReport = Object.entries(execStats)
      .map(([id, st]) => {
        const utilPct = Math.min(100, Math.round((st.busyMs / totalWallMs) * 1000) / 10);
        return `${id}:jobs=${st.jobs}(util=${utilPct}%)`;
      })
      .join(', ');

    console.log(
      `[LOAD-500 PASSED] jobs=${succeededCount}/${TOTAL_JOBS}, wall_ms=${totalWallMs}, p50_queue_wait_ms=${p50WaitMs}, p95_queue_wait_ms=${p95WaitMs}, executors=[${executorReport}]`
    );
  } finally {
    await Promise.all(executors.map((e) => e.stop()));
    await broker.close();
    await pgCluster.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
