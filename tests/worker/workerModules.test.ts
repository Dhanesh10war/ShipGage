import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { formatRunAsJunitXml } from '../../src/engine/junitFormatter';
import { createLinearIssue } from '../../src/engine/linearClient';
import { verifyStripeWebhookSignature } from '../../worker/billing.mjs';
import {
  extractPullRequestAuditTarget,
  formatPullRequestCommentMarkdown,
  postPullRequestVerdictComment,
  publishGitHubCheckRun,
  QAFORGE_PR_COMMENT_MARKER,
  verifyGitHubWebhookSignature,
} from '../../worker/githubWebhook.mjs';
import { createWorkerJobQueue } from '../../worker/jobQueue.mjs';
import {
  checkDistributedRateLimit,
  createServiceCircuitBreaker,
  createTtlCache,
} from '../../worker/infraResilience.mjs';
import { isAuthorizedWorkerRequest, resolveWorkerSecretFromEnv } from '../../worker/kmsVault.mjs';
import { runScheduledAudits } from '../../worker/scheduler.mjs';
import { createWorkerServer } from '../../worker/server.mjs';

describe('QAForge Production Worker Modules', () => {
  it('verifies GitHub HMAC-SHA256 signatures and extracts PR preview URLs', () => {
    const secret = 'whsec_qaforge_123';
    const body = Buffer.from(
      JSON.stringify({
        action: 'synchronize',
        repository: { full_name: 'acme/web' },
        pull_request: {
          number: 88,
          body: 'Preview deployed at https://pr-88.acme.pages.dev/dashboard for review.',
        },
      })
    );
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

    expect(verifyGitHubWebhookSignature(body, sig, secret)).toBe(true);
    expect(verifyGitHubWebhookSignature(body, 'sha256=deadbeef', secret)).toBe(false);

    const target = extractPullRequestAuditTarget('pull_request', JSON.parse(body.toString('utf8')));
    expect(target?.triggerType).toBe('CI_PULL_REQUEST');
    expect(target?.project.baseUrl).toBe('https://pr-88.acme.pages.dev/dashboard');
    expect(target?.project.githubRepo).toBe('acme/web');
  });

  it('resolves KMS/vault secrets and validates bearer auth headers', () => {
    expect(
      resolveWorkerSecretFromEnv({ QAFORGE_KMS_MASTER_KEY: 'kms-key', QAFORGE_VAULT_SECRET: 'v' })
    ).toBe('kms-key');
    expect(
      isAuthorizedWorkerRequest(
        { authorization: 'Bearer super-secret' },
        { QAFORGE_WORKER_SECRET: 'super-secret' }
      )
    ).toBe(true);
    expect(
      isAuthorizedWorkerRequest(
        { authorization: 'Bearer wrong' },
        { QAFORGE_WORKER_SECRET: 'super-secret' }
      )
    ).toBe(false);
  });

  it('runs nightly cron audits and notifies Slack only for verified defects', async () => {
    const notifySlack = vi.fn(async () => ({ via: 'direct-webhook' }));
    const summary = await runScheduledAudits({
      projects: [
        {
          id: 'p1',
          name: 'Checkout',
          baseUrl: 'https://checkout.dev',
          slackWebhookUrl: 'https://hooks.slack.com/services/T/B/S',
        },
      ],
      runAuditFn: async (proj: Record<string, unknown>) => ({
        id: 'run-cron-1',
        projectId: proj.id,
        projectName: proj.name,
        targetUrl: proj.baseUrl,
        status: 'FAILED',
        defectsCount: 1,
        defects: [
          { id: 'd1', verificationStatus: 'VERIFIED_DEFECT', errorMessage: 'HTTP 500' },
          { id: 'd2', verificationStatus: 'INTERMITTENT_WARNING', errorMessage: 'Flaky' },
        ],
      }),
      notifySlackFn: notifySlack,
    });

    expect(summary.totalProjects).toBe(1);
    expect(summary.failedRuns).toBe(1);
    expect(notifySlack).toHaveBeenCalledTimes(1);
  });

  it('serves /health, /readyz, enforces bearer auth, and uploads artifacts to R2 on /audit', async () => {
    const server = await createWorkerServer({
      env: {
        QAFORGE_WORKER_SECRET: 'worker-token-1',
        R2_ACCOUNT_ID: 'acct-1',
        R2_ACCESS_KEY_ID: 'key-1',
        R2_SECRET_ACCESS_KEY: 'secret-1',
        R2_BUCKET: 'qaforge-test',
        R2_PUBLIC_URL: 'https://r2.qaforge.dev',
      },
      engine: {
        buildR2ConfigFromEnv: () => ({
          accountId: 'acct-1',
          accessKeyId: 'key-1',
          secretAccessKey: 'secret-1',
          bucket: 'qaforge-test',
          publicBaseUrl: 'https://r2.qaforge.dev',
        }),
        uploadRunArtifactsToR2: async ({ run }: { run: { id: string } }) => ({
          run: {
            ...run,
            replayVideoUrl: `https://r2.qaforge.dev/runs/${run.id}/replay.webm`,
          },
        }),
        isValidGitHubRepoSlug: (r: string) => /.+\/.+/.test(r),
        runPlaywrightAudit: async (proj: { id: string; name: string; baseUrl: string }) => ({
          id: 'run-http-1',
          projectId: proj.id,
          projectName: proj.name,
          targetUrl: proj.baseUrl,
          status: 'PASSED',
          defectsCount: 0,
          defects: [],
          scripts: [],
          replayVideoUrl: `data:video/webm;base64,${Buffer.from('webm-data').toString('base64')}`,
        }),
        dispatchSlackAlert: async () => {},
      },
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
      expect(health.ok).toBe(true);
      expect(health.service).toBe('qaforge-worker');

      const unauth = await fetch(`http://127.0.0.1:${port}/audit`, {
        method: 'POST',
        body: JSON.stringify({ project: { id: '1', name: 'A', baseUrl: 'https://a.dev' } }),
      });
      expect(unauth.status).toBe(401);

      const auditRes = await fetch(`http://127.0.0.1:${port}/audit`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer worker-token-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ project: { id: '1', name: 'A', baseUrl: 'https://a.dev' } }),
      });
      expect(auditRes.status).toBe(200);
      const runPayload = (await auditRes.json()) as { replayVideoUrl?: string };
      expect(runPayload.replayVideoUrl).toBe('https://r2.qaforge.dev/runs/run-http-1/replay.webm');
    } finally {
      server.close();
    }
  });

  it('delegates jobQueue shim calls cleanly to the durable Broker interface', async () => {
    const enqueueMock = vi.fn(async () => ({ jobId: 'job-broker-1', deduped: false }));
    const getJobMock = vi.fn(async (id: string) => ({
      id,
      orgId: 'org-1',
      projectId: 'proj-1',
      status: 'succeeded',
      attempt: 0,
      maxAttempts: 3,
      leaseOwner: null,
      leaseVersion: 1,
      leaseExpiresAt: null,
      cancelRequestedAt: null,
      run: { id: 'run-q-1', status: 'PASSED', defectsCount: 0 },
      error: null,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    }));
    const queue = createWorkerJobQueue({
      broker: {
        enqueue: enqueueMock,
        claim: async () => null,
        heartbeat: async () => ({ ok: true, cancelRequested: false }),
        complete: async () => true,
        fail: async () => true,
        markCancelled: async () => true,
        releaseLeaseOnShutdown: async () => true,
        requestCancel: async () => ({ found: true, cancelRequested: true }),
        appendEvent: async () => 1,
        getJob: getJobMock,
        listEventsAfter: async () => [],
        subscribeEvents: async (_jobId, listener) => {
          listener({
            jobId: 'job-broker-1',
            seq: 1,
            ts: new Date().toISOString(),
            level: 'info',
            type: 'result',
            data: { run: { id: 'run-q-1' } },
          });
          return async () => {};
        },
        waitForWork: async () => {},
        recordArtifact: async () => {},
        getQueueDepth: async () => 2,
        reapExpiredLeases: async () => ({ reclaimed: 0, deadLettered: 0 }),
        close: async () => {},
      },
    });

    const first = await queue.enqueue({
      orgId: 'org-1',
      project: { id: 'proj-1', name: 'App' },
      idempotencyKey: 'repo:sha:preview',
    });
    expect(first.accepted).toBe(true);
    expect(first.jobId).toBe('job-broker-1');
    expect(enqueueMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        projectId: 'proj-1',
        idempotencyKey: 'repo:sha:preview',
      })
    );

    const job = await queue.getJob('job-broker-1');
    expect(job?.status).toBe('succeeded');
    const stats = await queue.getStats();
    expect(stats.queuedCount).toBe(2);
  });

  it('formats PR markdown verdicts and posts comments via GitHub REST API', async () => {
    const md = formatPullRequestCommentMarkdown({
      targetUrl: 'https://preview.app.dev',
      run: {
        status: 'FAILED',
        targetUrl: 'https://preview.app.dev',
        pagesCrawledCount: 3,
        actionsExecutedCount: 8,
        durationMs: 2450,
        intermittentWarningsCount: 1,
        replayVideoUrl: 'https://cdn.qaforge.dev/replay.webm',
        defects: [
          {
            type: 'Network500',
            severity: 'CRITICAL',
            verificationStatus: 'VERIFIED_DEFECT',
            reproductionCount: 2,
            errorMessage: 'HTTP 500 on POST /api/pay',
            failingLocator: "page.getByRole('button', { name: 'Pay' })",
          },
        ],
        scripts: [
          {
            fileName: 'regression-pay.spec.ts',
            codeContent: "test('pay', async () => {});",
          },
        ],
      },
    });

    expect(md).toContain('FAIL');
    expect(md).toContain('https://preview.app.dev');
    expect(md).toContain('regression-pay.spec.ts');

    let capturedUrl = '';
    const postRes = await postPullRequestVerdictComment({
      repo: 'acme/checkout',
      prNumber: 42,
      token: 'ghp_test_token',
      body: md,
      fetchFn: async (url) => {
        capturedUrl = String(url);
        return new Response(JSON.stringify({ id: 9001 }), { status: 201 });
      },
    });
    expect(postRes.posted).toBe(true);
    expect(capturedUrl).toBe('https://api.github.com/repos/acme/checkout/issues/42/comments');

    // Sticky PR comment updates existing marker comment via PATCH and posts GitHub Check Run
    let patchMethod = '';
    const updatedRes = await postPullRequestVerdictComment({
      repo: 'acme/checkout',
      prNumber: 42,
      token: 'ghp_test_token',
      body: md,
      fetchFn: async (url, init) => {
        if (String(url).includes('/issues/42/comments?per_page=30')) {
          return new Response(
            JSON.stringify([{ id: 777, body: `${QAFORGE_PR_COMMENT_MARKER}\nold` }]),
            { status: 200 }
          );
        }
        patchMethod = String(init?.method || '');
        return new Response(JSON.stringify({ html_url: 'https://github.com/comment/777' }), {
          status: 200,
        });
      },
    });
    expect(updatedRes.posted).toBe(true);
    expect(updatedRes.updated).toBe(true);
    expect(patchMethod).toBe('PATCH');

    const checkRun = await publishGitHubCheckRun({
      repo: 'acme/checkout',
      headSha: 'abc123def',
      run: {
        status: 'FAILED',
        pagesCrawledCount: 2,
        actionsExecutedCount: 4,
        intermittentWarningsCount: 0,
        defects: [{ verificationStatus: 'VERIFIED_DEFECT' }],
      },
      targetUrl: 'https://preview.app.dev',
      token: 'ghp_test_token',
      fetchFn: async () =>
        new Response(JSON.stringify({ html_url: 'https://github.com/runs/1' }), { status: 201 }),
    });
    expect(checkRun.published).toBe(true);
  });

  it('verifies Stripe HMAC-SHA256 webhook signatures with replay-window enforcement', () => {
    const secret = 'whsec_stripe_123';
    const rawBody = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const nowSec = 1_700_000_000;
    const sig = crypto.createHmac('sha256', secret).update(`${nowSec}.${rawBody}`).digest('hex');

    expect(
      verifyStripeWebhookSignature(rawBody, `t=${nowSec},v1=${sig}`, secret, nowSec + 10)
    ).toBe(true);
    expect(
      verifyStripeWebhookSignature(rawBody, `t=${nowSec},v1=${sig}`, secret, nowSec + 900)
    ).toBe(false);
    expect(
      verifyStripeWebhookSignature(rawBody, `t=${nowSec},v1=deadbeef`, secret, nowSec + 10)
    ).toBe(false);
  });

  it('exports JUnit XML reports in enterprise VPC agent and creates Linear GraphQL issues', async () => {
    const xml = formatRunAsJunitXml({
      targetUrl: 'https://internal.corp',
      pagesCrawledCount: 2,
      durationMs: 1500,
      defects: [
        {
          id: 'd-junit-1',
          testRunId: 'r-junit-1',
          type: 'Network500',
          prdType: 'NETWORK_FAILURE',
          severity: 'CRITICAL',
          verificationStatus: 'VERIFIED_DEFECT',
          reproducedSuccessfully: true,
          errorMessage: 'HTTP 500 on /api/checkout',
          pageUrl: 'https://internal.corp/checkout',
          failingLocator: "page.getByRole('button', { name: 'Pay' })",
          reproductionCount: 2,
          reproductionSteps: [],
          snapshots: [],
          createdAt: new Date().toISOString(),
        },
      ],
    });
    expect(xml).toContain('<testsuite');
    expect(xml).toContain('failures="1"');
    expect(xml).toContain('HTTP 500 on /api/checkout');

    const linearIssue = await createLinearIssue({
      apiKey: 'lin_api_test',
      teamId: 'team-eng',
      projectName: 'Internal Checkout',
      defect: {
        id: 'd-lin',
        testRunId: 'r-1',
        type: 'Network500',
        prdType: 'NETWORK_FAILURE',
        severity: 'CRITICAL',
        verificationStatus: 'VERIFIED_DEFECT',
        reproductionCount: 2,
        reproducedSuccessfully: true,
        errorMessage: 'HTTP 500',
        pageUrl: 'https://internal.corp/checkout',
        failingLocator: "page.getByRole('button', { name: 'Pay' })",
        reproductionSteps: [],
        snapshots: [],
        createdAt: new Date().toISOString(),
      },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            data: {
              issueCreate: {
                success: true,
                issue: {
                  id: 'lin-1',
                  identifier: 'ENG-42',
                  url: 'https://linear.app/acme/issue/ENG-42',
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    expect(linearIssue.identifier).toBe('ENG-42');
    expect(linearIssue.url).toContain('ENG-42');
  });

  it('supports distributed Upstash Redis rate limiting, memory fallback, TTL caching, and worker circuit breakers', async () => {
    let t = 10_000;
    const cache = createTtlCache({ defaultTtlMs: 5_000, now: () => t });
    cache.set('billing:org-1', { planTier: 'growth' });
    expect(cache.get('billing:org-1')).toEqual({ planTier: 'growth' });
    t += 5_000;
    expect(cache.get('billing:org-1')).toBeUndefined();

    const buckets = new Map();
    const redisBreaker = createServiceCircuitBreaker('redis-test', {
      failureThreshold: 1,
      resetTimeoutMs: 10_000,
    });
    const redisOk = await checkDistributedRateLimit({
      memoryBuckets: buckets,
      clientKey: '203.0.113.10',
      limit: 2,
      redisUrl: 'https://redis.upstash.io',
      redisToken: 'tok-123',
      circuitBreaker: redisBreaker,
      fetchFn: (async () =>
        new Response(JSON.stringify([{ result: 3 }, { result: 1 }]), {
          status: 200,
        })) as typeof fetch,
    });
    expect(redisOk.source).toBe('redis');
    expect(redisOk.allowed).toBe(false);

    // Fallback gracefully to in-memory limiter when Redis fails and trips breaker
    const memFallback = await checkDistributedRateLimit({
      memoryBuckets: buckets,
      clientKey: '203.0.113.10',
      limit: 5,
      redisUrl: 'https://redis.upstash.io',
      redisToken: 'tok-123',
      circuitBreaker: redisBreaker,
      fetchFn: (async () => {
        throw new Error('Redis timeout');
      }) as typeof fetch,
    });
    expect(memFallback.source).toBe('memory');
    expect(memFallback.allowed).toBe(true);
    expect(redisBreaker.getSnapshot().state).toBe('OPEN');
  });
});
