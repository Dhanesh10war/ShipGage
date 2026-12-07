import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BILLING_PLANS,
  createStripeCheckoutSession,
  createStripePortalSession,
  resolveStripePriceId,
  verifyStripeWebhookSignature,
} from './billing.mjs';
import {
  extractPullRequestAuditTarget,
  formatPullRequestCommentMarkdown,
  postPullRequestVerdictComment,
  publishGitHubCheckRun,
  verifyGitHubWebhookSignature,
} from './githubWebhook.mjs';
import {
  checkDistributedRateLimit,
  createServiceCircuitBreaker,
  createTtlCache,
} from './infraResilience.mjs';
import { createWorkerJobQueue } from './jobQueue.mjs';
import {
  isAuthorizedWorkerRequest,
  resolveClientIp,
  resolveWorkerSecretFromEnv,
} from './kmsVault.mjs';
import { validateCrawlTargetNetworkSafe } from './networkGuard.mjs';
import { runScheduledAudits } from './scheduler.mjs';
import {
  buildSupabaseServiceConfig,
  consumeOrgMonthlyQuota,
  enqueueDurableAuditJob,
  getOrgBillingStatus,
  listScheduledProjectsFromSupabase,
  recordAuditLog,
  updateDurableAuditJob,
  upsertOrgSubscription,
} from './supabaseStore.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function loadWorkerEngine() {
  const bundlePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!fs.existsSync(bundlePath)) {
    throw new Error(
      `Compiled worker engine not found at ${bundlePath}. Run "npm run build:worker" first.`
    );
  }
  return import(bundlePath);
}

/**
 * @param {http.IncomingMessage} req
 * @param {number} [limitBytes]
 * @returns {Promise<Buffer>}
 */
function readRawBody(req, limitBytes = 10_000_000) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (/** @type {Buffer | string} */ chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limitBytes) {
        reject(new Error('Request payload exceeds 10MB limit.'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} data
 */
function sendJson(res, statusCode, data) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

/**
 * @param {any} run
 * @param {string} artifactDir
 * @param {string} baseOrigin
 */
function persistLocalArtifacts(run, artifactDir, baseOrigin) {
  if (!artifactDir) return run;
  const runDir = path.join(artifactDir, run.id);
  fs.mkdirSync(runDir, { recursive: true });
  const artifactUrls = [...(run.artifactUrls || [])];
  let replayVideoUrl = run.replayVideoUrl;
  let traceUrl = run.traceUrl;

  if (replayVideoUrl && replayVideoUrl.startsWith('data:video/')) {
    const b64 = replayVideoUrl.split(',')[1];
    if (b64) {
      fs.writeFileSync(path.join(runDir, 'replay.webm'), Buffer.from(b64, 'base64'));
      replayVideoUrl = `${baseOrigin}/artifacts/${encodeURIComponent(run.id)}/replay.webm`;
      artifactUrls.push(replayVideoUrl);
    }
  }

  if (traceUrl && traceUrl.startsWith('data:application/zip')) {
    const b64 = traceUrl.split(',')[1];
    if (b64) {
      fs.writeFileSync(path.join(runDir, 'trace.zip'), Buffer.from(b64, 'base64'));
      traceUrl = `${baseOrigin}/artifacts/${encodeURIComponent(run.id)}/trace.zip`;
      artifactUrls.push(traceUrl);
    }
  }

  const nextDefects = (run.defects || []).map((/** @type {any} */ defect) => {
    if (defect.screenshotUrl && defect.screenshotUrl.startsWith('data:image/png;base64,')) {
      const b64 = defect.screenshotUrl.split(',')[1];
      if (b64) {
        const fileName = `${defect.id}.png`;
        fs.writeFileSync(path.join(runDir, fileName), Buffer.from(b64, 'base64'));
        const url = `${baseOrigin}/artifacts/${encodeURIComponent(run.id)}/${encodeURIComponent(fileName)}`;
        artifactUrls.push(url);
        return { ...defect, screenshotUrl: url };
      }
    }
    return defect;
  });

  return { ...run, replayVideoUrl, traceUrl, defects: nextDefects, artifactUrls };
}

/**
 * @param {{
 *   engine?: any;
 *   env?: Record<string, string | undefined>;
 *   artifactDir?: string;
 * }} [options]
 */
export async function createWorkerServer(options = {}) {
  const engine = options.engine || (await loadWorkerEngine());
  const env = options.env || process.env;
  const artifactDir =
    options.artifactDir ??
    env.QAFORGE_ARTIFACT_DIR ??
    path.join(projectRoot, 'test-results', 'worker-artifacts');

  const rawAllowedCors = env.QAFORGE_ALLOWED_ORIGIN?.trim();
  const allowedOriginsList = rawAllowedCors
    ? rawAllowedCors
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const maxConcurrentAudits = Math.max(1, Number(env.QAFORGE_MAX_CONCURRENCY || 2));
  const monthlyRunLimit = Math.max(0, Number(env.QAFORGE_MONTHLY_RUN_LIMIT || 0));
  const supabaseCfg = buildSupabaseServiceConfig(env);
  const allowPrivateTargets =
    env.NODE_ENV !== 'production' || env.QAFORGE_ALLOW_PRIVATE_TARGETS === 'true';
  const instanceId = env.FLY_MACHINE_ID || env.QAFORGE_INSTANCE_ID || os.hostname();
  const rateBuckets = new Map();
  const billingStatusCache = createTtlCache({ defaultTtlMs: 15_000, maxEntries: 500 });
  const supabaseBreaker = createServiceCircuitBreaker('supabase', {
    failureThreshold: 3,
    resetTimeoutMs: 25_000,
  });
  const githubBreaker = createServiceCircuitBreaker('github', {
    failureThreshold: 3,
    resetTimeoutMs: 30_000,
  });
  const slackBreaker = createServiceCircuitBreaker('slack', {
    failureThreshold: 3,
    resetTimeoutMs: 30_000,
  });
  const redisBreaker = createServiceCircuitBreaker('redis', {
    failureThreshold: 2,
    resetTimeoutMs: 20_000,
  });
  const redisUrl = env.UPSTASH_REDIS_REST_URL?.trim();
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  let activeAudits = 0;
  let auditsTotalCount = 0;
  let verifiedDefectsTotalCount = 0;

  /**
   * @param {string} rawUrl
   * @returns {Promise<{ valid: true; url?: URL } | { valid: false; reason: string }>}
   */
  const assertSafeTargetUrl = async (rawUrl) => {
    if (typeof engine.validateCrawlTargetUrl !== 'function') {
      return { valid: true };
    }
    return validateCrawlTargetNetworkSafe(rawUrl, engine, {
      allowLocalhost: allowPrivateTargets,
    });
  };

  /**
   * @param {string | undefined} orgId
   * @returns {Promise<
   *   | { allowed: true; runsUsed?: number; monthlyLimit?: number; planTier?: string }
   *   | { allowed: false; runsUsed: number; monthlyLimit: number; planTier?: string }
   * >}
   */
  const enforceOrgQuota = async (orgId) => {
    if (!supabaseCfg || !orgId) return { allowed: true };
    try {
      const q = await supabaseBreaker.execute(() => consumeOrgMonthlyQuota(supabaseCfg, orgId));
      billingStatusCache.invalidate(`billing:${orgId}`);
      if (q.allowed) {
        return {
          allowed: true,
          runsUsed: q.runsUsed,
          monthlyLimit: q.monthlyLimit,
          planTier: q.planTier,
        };
      }
      return {
        allowed: false,
        runsUsed: q.runsUsed,
        monthlyLimit: q.monthlyLimit,
        planTier: q.planTier,
      };
    } catch {
      return { allowed: true };
    }
  };

  /**
   * @param {any} run
   * @param {string} hostOrigin
   */
  const persistArtifacts = async (run, hostOrigin) => {
    auditsTotalCount += 1;
    verifiedDefectsTotalCount += Number(run?.defectsCount || 0);
    const r2Config = engine.buildR2ConfigFromEnv(env);
    if (r2Config) {
      const uploaded = await engine.uploadRunArtifactsToR2({ run, config: r2Config });
      return uploaded.run;
    }
    return persistLocalArtifacts(run, artifactDir, hostOrigin);
  };

  const jobQueue = createWorkerJobQueue({
    maxConcurrent: maxConcurrentAudits,
    monthlyRunLimit,
    executeJobFn: async ({ project, options: jobOpts, onLog }) => {
      const workerSecret = resolveWorkerSecretFromEnv(env, jobOpts.workerSecret);
      const durableId = jobOpts.durableJobId;
      try {
        const run = await engine.runPlaywrightAudit(project, {
          ...jobOpts,
          workerSecret,
          allowPrivateTargets,
          geminiApiKey: env.GEMINI_API_KEY,
          onLog,
        });
        const persisted = await persistArtifacts(run, jobOpts.hostOrigin || 'http://127.0.0.1');
        if (supabaseCfg && durableId) {
          await updateDurableAuditJob(supabaseCfg, durableId, {
            status: 'COMPLETED',
            completed_at: new Date().toISOString(),
            logs_json: persisted.logs ?? [],
          }).catch(() => {});
        }
        return persisted;
      } catch (err) {
        if (supabaseCfg && durableId) {
          await updateDurableAuditJob(supabaseCfg, durableId, {
            status: 'FAILED',
            completed_at: new Date().toISOString(),
            error_message: err instanceof Error ? err.message : String(err),
          }).catch(() => {});
        }
        throw err;
      }
    },
  });

  const server = http.createServer(async (req, res) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (allowedOriginsList.length > 0) {
      if (reqOrigin && allowedOriginsList.includes(reqOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
      }
    } else if (env.NODE_ENV !== 'production') {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-QAForge-Secret, X-Hub-Signature-256, X-GitHub-Event, Stripe-Signature'
    );

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const origin = `${reqUrl.protocol}//${reqUrl.host}`;
    const clientIp = resolveClientIp(req.headers, req.socket?.remoteAddress);

    try {
      if (req.method === 'GET' && reqUrl.pathname === '/metrics') {
        const stats = jobQueue.getStats();
        const openBreakers = [supabaseBreaker, githubBreaker, slackBreaker, redisBreaker].filter(
          (b) => b.getSnapshot().state === 'OPEN'
        ).length;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.end(
          [
            `# TYPE qaforge_audits_active gauge`,
            `qaforge_audits_active ${activeAudits}`,
            `# TYPE qaforge_audits_total counter`,
            `qaforge_audits_total ${auditsTotalCount}`,
            `# TYPE qaforge_defects_verified_total counter`,
            `qaforge_defects_verified_total ${verifiedDefectsTotalCount}`,
            `# TYPE qaforge_queue_retained_jobs gauge`,
            `qaforge_queue_retained_jobs ${stats.retainedJobs}`,
            `# TYPE qaforge_quota_runs_metered counter`,
            `qaforge_quota_runs_metered ${stats.totalRunsMetered}`,
            `# TYPE qaforge_cache_entries gauge`,
            `qaforge_cache_entries ${billingStatusCache.size()}`,
            `# TYPE qaforge_circuit_breaker_open gauge`,
            `qaforge_circuit_breaker_open ${openBreakers}`,
            '',
          ].join('\n')
        );
        return;
      }

      if (
        req.method === 'GET' &&
        (reqUrl.pathname === '/health' || reqUrl.pathname === '/readyz')
      ) {
        sendJson(res, 200, {
          ok: true,
          ready: true,
          service: 'qaforge-worker',
          version: '1.0.0',
          instanceId,
          launchMode: env.STRIPE_SECRET_KEY?.trim() ? 'paid-stripe' : 'limited-early-access',
          activeAudits,
          maxConcurrentAudits,
          queueStats: jobQueue.getStats(),
          rateLimiterBackend: redisUrl && redisToken ? 'redis' : 'memory',
          circuitBreakers: {
            supabase: supabaseBreaker.getSnapshot().state,
            github: githubBreaker.getSnapshot().state,
            slack: slackBreaker.getSnapshot().state,
            redis: redisBreaker.getSnapshot().state,
          },
          r2Configured: Boolean(engine.buildR2ConfigFromEnv(env)),
          supabaseConfigured: Boolean(supabaseCfg),
          stripeConfigured: Boolean(env.STRIPE_SECRET_KEY),
          geminiVisionConfigured: Boolean(env.GEMINI_API_KEY),
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname.startsWith('/artifacts/')) {
        const parts = reqUrl.pathname
          .replace(/^\/artifacts\//, '')
          .split('/')
          .filter(Boolean);
        if (parts.length !== 2) {
          sendJson(res, 404, { error: 'Artifact not found' });
          return;
        }
        const safeRunId = path.basename(decodeURIComponent(parts[0]));
        const safeFile = path.basename(decodeURIComponent(parts[1]));
        const filePath = path.join(artifactDir, safeRunId, safeFile);
        if (!fs.existsSync(filePath)) {
          sendJson(res, 404, { error: 'Artifact not found' });
          return;
        }
        res.statusCode = 200;
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader(
          'Content-Type',
          safeFile.endsWith('.webm')
            ? 'video/webm'
            : safeFile.endsWith('.png')
              ? 'image/png'
              : safeFile.endsWith('.zip')
                ? 'application/zip'
                : 'application/octet-stream'
        );
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      const rateStatus = await checkDistributedRateLimit({
        memoryBuckets: rateBuckets,
        clientKey: clientIp,
        limit: Number(env.QAFORGE_RATE_LIMIT_PER_MIN || 30),
        windowMs: 60_000,
        redisUrl,
        redisToken,
        circuitBreaker: redisBreaker,
      });
      res.setHeader('X-RateLimit-Backend', rateStatus.source);
      if (!rateStatus.allowed) {
        res.setHeader('Retry-After', String(rateStatus.retryAfterSec));
        sendJson(res, 429, {
          error: `Rate limit exceeded. Retry in ${rateStatus.retryAfterSec}s.`,
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/webhooks/stripe') {
        const rawBody = await readRawBody(req);
        const signature = req.headers['stripe-signature'];
        if (!verifyStripeWebhookSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET)) {
          sendJson(res, 401, { error: 'Invalid Stripe webhook signature' });
          return;
        }
        const event = JSON.parse(rawBody.toString('utf8') || '{}');
        const obj = event.data?.object || {};
        const orgId = obj.metadata?.org_id || obj.client_reference_id;
        if (supabaseCfg && orgId) {
          if (
            event.type === 'checkout.session.completed' ||
            event.type === 'customer.subscription.updated'
          ) {
            const tierRaw = obj.metadata?.plan_tier;
            const planTier = tierRaw === 'enterprise' || tierRaw === 'growth' ? tierRaw : 'starter';
            await upsertOrgSubscription(supabaseCfg, {
              orgId,
              stripeCustomerId: obj.customer,
              stripeSubscriptionId: obj.subscription || obj.id,
              planTier,
              status: obj.status || 'active',
              currentPeriodEnd: obj.current_period_end
                ? new Date(obj.current_period_end * 1000).toISOString()
                : undefined,
            });
          } else if (event.type === 'customer.subscription.deleted') {
            await upsertOrgSubscription(supabaseCfg, {
              orgId,
              stripeCustomerId: obj.customer,
              stripeSubscriptionId: obj.id,
              planTier: 'starter',
              status: 'canceled',
            });
          }
        }
        sendJson(res, 200, { received: true });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/webhooks/github') {
        const rawBody = await readRawBody(req);
        const signature = req.headers['x-hub-signature-256'];
        if (!verifyGitHubWebhookSignature(rawBody, signature, env.QAFORGE_GITHUB_WEBHOOK_SECRET)) {
          sendJson(res, 401, { error: 'Invalid GitHub webhook signature' });
          return;
        }
        const eventName = String(req.headers['x-github-event'] || 'pull_request');
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        const target = extractPullRequestAuditTarget(eventName, payload);
        if (!target) {
          sendJson(res, 202, { accepted: false, reason: 'No preview URL or actionable PR event' });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(target.project.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        activeAudits += 1;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env);
          let run = await engine.runPlaywrightAudit(target.project, {
            triggerType: target.triggerType,
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          run = await persistArtifacts(run, origin);

          let prCommentPosted = false;
          let checkRunPublished = false;
          if (target.repoFullName && env.GITHUB_TOKEN) {
            if (target.prNumber) {
              const commentBody = formatPullRequestCommentMarkdown({
                run,
                targetUrl: target.project.baseUrl,
              });
              const commentRes = await postPullRequestVerdictComment({
                repo: target.repoFullName,
                prNumber: target.prNumber,
                token: env.GITHUB_TOKEN,
                body: commentBody,
              });
              prCommentPosted = commentRes.posted;
            }
            if (target.headSha) {
              const checkRes = await publishGitHubCheckRun({
                repo: target.repoFullName,
                headSha: target.headSha,
                run,
                targetUrl: target.project.baseUrl,
                token: env.GITHUB_TOKEN,
              });
              checkRunPublished = checkRes.published;
            }
          }

          sendJson(res, 200, { ...run, prCommentPosted, checkRunPublished });
        } finally {
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (!isAuthorizedWorkerRequest(req.headers, env)) {
        sendJson(res, 401, { error: 'Unauthorized worker request' });
        return;
      }

      // Async Durable-Style Job Queue routes (/jobs, /jobs/:id, /jobs/:id/stream)
      if (req.method === 'POST' && reqUrl.pathname === '/jobs') {
        const rawBody = await readRawBody(req);
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!payload.project || !payload.project.baseUrl) {
          sendJson(res, 400, { error: 'Missing project.baseUrl' });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(payload.project.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const quota = await enforceOrgQuota(payload.orgId);
        if (!quota.allowed) {
          sendJson(res, 429, {
            error: `Monthly plan quota exceeded (${quota.runsUsed}/${quota.monthlyLimit}). Upgrade to continue.`,
          });
          return;
        }
        let durableJobId;
        if (supabaseCfg && payload.orgId && payload.project.id) {
          const row = await enqueueDurableAuditJob(supabaseCfg, {
            orgId: payload.orgId,
            projectId: payload.project.id,
            triggerType: payload.options?.triggerType || 'MANUAL',
            payload: { baseUrl: payload.project.baseUrl },
          }).catch(() => null);
          durableJobId = row?.id;
          await recordAuditLog(supabaseCfg, {
            orgId: payload.orgId,
            action: 'audit.queued',
            resourceType: 'project',
            resourceId: payload.project.id,
            metadata: { baseUrl: payload.project.baseUrl },
          }).catch(() => {});
        }
        const enqueued = jobQueue.enqueue({
          project: payload.project,
          options: {
            ...(payload.options || {}),
            workerSecret: payload.workerSecret,
            hostOrigin: origin,
            durableJobId,
          },
        });
        if (!enqueued.accepted) {
          sendJson(res, 429, { error: enqueued.reason });
          return;
        }
        sendJson(res, 202, {
          jobId: enqueued.jobId,
          durableJobId,
          status: enqueued.status,
          pollUrl: `${origin}/jobs/${enqueued.jobId}`,
          streamUrl: `${origin}/jobs/${enqueued.jobId}/stream`,
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname.startsWith('/jobs/')) {
        const subPath = reqUrl.pathname.replace(/^\/jobs\//, '');
        if (subPath.endsWith('/stream')) {
          const jobId = decodeURIComponent(subPath.replace(/\/stream$/, ''));
          const job = jobQueue.getJob(jobId);
          if (!job) {
            sendJson(res, 404, { error: 'Job not found' });
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');

          const unsubscribe = jobQueue.subscribe(jobId, (evt) => {
            if (!res.writableEnded) {
              res.write(`${JSON.stringify(evt)}\n`);
            }
            if ((evt.type === 'result' || evt.type === 'error') && !res.writableEnded) {
              res.end();
            }
          });
          req.on('close', () => unsubscribe?.());
          return;
        }

        const jobId = decodeURIComponent(subPath);
        const job = jobQueue.getJob(jobId);
        if (!job) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        sendJson(res, 200, job);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/audit') {
        const rawBody = await readRawBody(req);
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!payload.project || !payload.project.baseUrl) {
          sendJson(res, 400, { error: 'Missing project.baseUrl' });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(payload.project.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const quota = await enforceOrgQuota(payload.orgId);
        if (!quota.allowed) {
          sendJson(res, 429, {
            error: `Monthly plan quota exceeded (${quota.runsUsed}/${quota.monthlyLimit}). Upgrade to continue.`,
          });
          return;
        }
        if (monthlyRunLimit > 0 && auditsTotalCount >= monthlyRunLimit) {
          sendJson(res, 429, {
            error: `Early access capacity limit reached (${auditsTotalCount}/${monthlyRunLimit}).`,
          });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        activeAudits += 1;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env, payload.workerSecret);
          let run = await engine.runPlaywrightAudit(payload.project, {
            ...(payload.options || {}),
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          run = await persistArtifacts(run, origin);
          sendJson(res, 200, run);
        } finally {
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/audit/stream') {
        const rawBody = await readRawBody(req);
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!payload.project || !payload.project.baseUrl) {
          sendJson(res, 400, { error: 'Missing project.baseUrl' });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(payload.project.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');

        activeAudits += 1;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env, payload.workerSecret);
          let run = await engine.runPlaywrightAudit(payload.project, {
            ...(payload.options || {}),
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
            onLog: (/** @type {string} */ line) => {
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'log', line })}\n`);
              }
            },
          });
          run = await persistArtifacts(run, origin);
          if (!res.writableEnded) {
            res.write(`${JSON.stringify({ type: 'result', run })}\n`);
            res.end();
          }
        } catch (streamErr) {
          if (!res.writableEnded) {
            res.write(
              `${JSON.stringify({ type: 'error', error: streamErr instanceof Error ? streamErr.message : String(streamErr) })}\n`
            );
            res.end();
          }
        } finally {
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/replay-defect') {
        const rawBody = await readRawBody(req);
        const { project, defect, workerSecret } = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!project?.baseUrl || !defect) {
          sendJson(res, 400, { error: 'Missing project or defect payload' });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(project.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const effectiveSecret = resolveWorkerSecretFromEnv(env, workerSecret);
        const replayRes = await engine.replaySingleDefect(project, defect, {
          workerSecret: effectiveSecret,
          allowPrivateTargets,
        });
        sendJson(res, 200, replayRes);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/verify-spec') {
        if (env.NODE_ENV === 'production' && env.QAFORGE_SANDBOX_SPEC_RUNNER !== 'true') {
          sendJson(res, 403, {
            error:
              'Arbitrary .spec.ts execution on shared cloud workers requires QAFORGE_SANDBOX_SPEC_RUNNER=true inside an isolated sandbox container.',
          });
          return;
        }
        const rawBody = await readRawBody(req);
        const { fileName, codeContent } = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!codeContent || typeof codeContent !== 'string') {
          sendJson(res, 400, { error: 'Missing codeContent' });
          return;
        }
        const verification = await engine.verifyPlaywrightSpecCode({
          fileName: fileName || 'qaforge-verify.spec.ts',
          codeContent,
          projectRoot,
        });
        sendJson(res, 200, verification);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/billing/plans') {
        res.setHeader('Cache-Control', 'public, max-age=300');
        sendJson(res, 200, {
          launchMode: env.STRIPE_SECRET_KEY?.trim() ? 'paid-stripe' : 'limited-early-access',
          stripeEnabled: Boolean(env.STRIPE_SECRET_KEY?.trim()),
          plans: BILLING_PLANS,
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/billing/status') {
        const orgId = reqUrl.searchParams.get('orgId')?.trim();
        if (!orgId) {
          sendJson(res, 400, { error: 'Missing orgId query parameter' });
          return;
        }
        if (!supabaseCfg) {
          sendJson(res, 200, {
            orgId,
            planTier: 'starter',
            status: 'active',
            runsUsedCurrentMonth: jobQueue.getStats().totalRunsMetered,
            monthlyRunLimit: monthlyRunLimit || 150,
          });
          return;
        }
        const cacheKey = `billing:${orgId}`;
        const cached = billingStatusCache.get(cacheKey);
        if (cached) {
          res.setHeader('X-Cache', 'HIT');
          sendJson(res, 200, cached);
          return;
        }
        const status = await supabaseBreaker.execute(() => getOrgBillingStatus(supabaseCfg, orgId));
        billingStatusCache.set(cacheKey, status);
        res.setHeader('X-Cache', 'MISS');
        sendJson(res, 200, status);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/billing/checkout') {
        const rawBody = await readRawBody(req);
        const { orgId, orgEmail, planTier, successUrl, cancelUrl } = JSON.parse(
          rawBody.toString('utf8') || '{}'
        );
        const stripeSecret = env.STRIPE_SECRET_KEY?.trim();
        const priceId = resolveStripePriceId(planTier, env);
        if (!stripeSecret || !priceId) {
          sendJson(res, 503, {
            error:
              'Stripe billing is not configured on this worker (set STRIPE_SECRET_KEY & STRIPE_PRICE_*).',
          });
          return;
        }
        if (!orgId || !successUrl || !cancelUrl) {
          sendJson(res, 400, { error: 'Missing orgId, successUrl, or cancelUrl' });
          return;
        }
        const session = await createStripeCheckoutSession({
          secretKey: stripeSecret,
          priceId,
          orgId,
          orgEmail,
          planTier,
          successUrl,
          cancelUrl,
        });
        sendJson(res, 200, session);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/billing/portal') {
        const rawBody = await readRawBody(req);
        const { customerId, returnUrl } = JSON.parse(rawBody.toString('utf8') || '{}');
        const stripeSecret = env.STRIPE_SECRET_KEY?.trim();
        if (!stripeSecret) {
          sendJson(res, 503, { error: 'Stripe billing is not configured.' });
          return;
        }
        if (!customerId || !returnUrl) {
          sendJson(res, 400, { error: 'Missing customerId or returnUrl' });
          return;
        }
        const portal = await createStripePortalSession({
          secretKey: stripeSecret,
          customerId,
          returnUrl,
        });
        sendJson(res, 200, portal);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/slack-notify') {
        const rawBody = await readRawBody(req);
        const { webhookUrl, payload } = JSON.parse(rawBody.toString('utf8') || '{}');
        const check = engine.validateExternalWebhookUrl(String(webhookUrl || ''));
        if (!check.valid) {
          sendJson(res, 400, { error: check.reason });
          return;
        }
        const upstream = await slackBreaker.execute(() =>
          fetch(check.url.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload ?? {}),
          })
        );
        sendJson(res, upstream.ok ? 200 : upstream.status, {
          ok: upstream.ok,
          status: upstream.status,
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/github-issue') {
        const rawBody = await readRawBody(req);
        const { repo, title, body, labels, token } = JSON.parse(rawBody.toString('utf8') || '{}');
        const effectiveToken = (token || env.GITHUB_TOKEN || '').trim();
        if (!engine.isValidGitHubRepoSlug(repo)) {
          sendJson(res, 400, { error: 'Invalid GitHub repo slug (expected owner/repo)' });
          return;
        }
        if (!effectiveToken) {
          sendJson(res, 400, {
            error: 'Missing GitHub token (pass token or configure GITHUB_TOKEN on worker)',
          });
          return;
        }
        const ghRes = await githubBreaker.execute(() =>
          fetch(`https://api.github.com/repos/${repo}/issues`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${effectiveToken}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ title, body, labels: labels || ['qaforge', 'bug'] }),
          })
        );
        const ghText = await ghRes.text();
        res.statusCode = ghRes.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(ghText);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/linear-issue') {
        const rawBody = await readRawBody(req);
        const { teamId, projectName, defect, script, apiKey } = JSON.parse(
          rawBody.toString('utf8') || '{}'
        );
        const effectiveKey = (apiKey || env.LINEAR_API_KEY || '').trim();
        if (!effectiveKey || !teamId || !defect) {
          sendJson(res, 400, {
            error: 'Missing teamId, defect, or Linear API key (LINEAR_API_KEY)',
          });
          return;
        }
        const issue = await engine.createLinearIssue({
          apiKey: effectiveKey,
          teamId,
          projectName: projectName || 'QAForge Target',
          defect,
          script,
        });
        sendJson(res, 200, issue);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/cron/nightly') {
        const rawBody = await readRawBody(req);
        const parsedCron = JSON.parse(rawBody.toString('utf8') || '{}');
        let projects = Array.isArray(parsedCron.projects) ? parsedCron.projects : [];
        if (projects.length === 0 && supabaseCfg) {
          projects = await listScheduledProjectsFromSupabase(supabaseCfg);
        }
        const safeProjects = [];
        for (const p of projects) {
          if (!p?.baseUrl) continue;
          const safety = await assertSafeTargetUrl(p.baseUrl);
          if (safety.valid) safeProjects.push(p);
        }
        const workerSecret = resolveWorkerSecretFromEnv(env);
        const summary = await runScheduledAudits({
          projects: safeProjects,
          runAuditFn: (/** @type {any} */ proj, /** @type {{ triggerType: string }} */ opts) =>
            engine.runPlaywrightAudit(proj, {
              ...opts,
              workerSecret,
              allowPrivateTargets,
              geminiApiKey: env.GEMINI_API_KEY,
            }),
          persistArtifactsFn: (/** @type {any} */ run) => persistArtifacts(run, origin),
          notifySlackFn: ({ webhookUrl, defect, project }) =>
            engine.dispatchSlackAlert({ webhookUrl, defect, project }),
        });
        sendJson(res, 200, summary);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      if (env.QAFORGE_JSON_LOGS === 'true') {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: 'error',
            path: reqUrl.pathname,
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  const cronIntervalMs = Number(env.QAFORGE_CRON_INTERVAL_MS || 0);
  if (cronIntervalMs >= 60_000 && supabaseCfg) {
    const cronTimer = setInterval(async () => {
      try {
        const scheduled = await listScheduledProjectsFromSupabase(supabaseCfg);
        const safe = [];
        for (const p of scheduled) {
          if (!p?.baseUrl) continue;
          const check = await assertSafeTargetUrl(p.baseUrl);
          if (check.valid) safe.push(p);
        }
        if (safe.length > 0) {
          await runScheduledAudits({
            projects: safe,
            runAuditFn: (/** @type {any} */ proj, /** @type {{ triggerType: string }} */ opts) =>
              engine.runPlaywrightAudit(proj, {
                ...opts,
                workerSecret: resolveWorkerSecretFromEnv(env),
                allowPrivateTargets,
                geminiApiKey: env.GEMINI_API_KEY,
              }),
            persistArtifactsFn: (/** @type {any} */ run) =>
              persistArtifacts(run, 'http://127.0.0.1'),
            notifySlackFn: ({ webhookUrl, defect, project }) =>
              engine.dispatchSlackAlert({ webhookUrl, defect, project }),
          });
        }
      } catch {
        // Keep background cron loop resilient
      }
    }, cronIntervalMs);
    cronTimer.unref();
    server.on('close', () => clearInterval(cronTimer));
  }

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  createWorkerServer()
    .then((server) => {
      server.listen(port, host, () => {
        console.log(`QAForge Worker listening on http://${host}:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start QAForge Worker:', err);
      process.exit(1);
    });
}
