import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  fetchQualityAnalyticsFromPostgres,
  normalizeAnalyticsWindowDays,
  recordRunToAnalyticsTables,
  updateDefectDispositionSql,
} from '../analyticsRollup.mjs';
import {
  BILLING_PLANS,
  createStripeCheckoutSession,
  createStripePortalSession,
  resolveStripePriceId,
  verifyStripeWebhookSignature,
} from '../billing.mjs';
import {
  applyPlanExecutionGuardrails,
  calculateActualComputeUnits,
  estimateAuditComputeUnits,
  getOrgBillingStatusSql,
  releaseOrgComputeUnits,
  reserveOrgComputeUnits,
  settleOrgComputeUnits,
} from '../metering.mjs';
import { verifyUnifiedDiffInScratchSandbox } from '../executor/scratch.mjs';
import {
  handleDeploymentStatusWebhook,
  recordWebhookDeliveryIfNew,
} from '../github/deployments.mjs';
import { deliverFixProposalToGitHub } from '../github/fixPr.mjs';
import {
  createShareLinkRecord,
  resolveShareLinkSnapshot,
  revokeShareLinkRecord,
} from '../shareLinks.mjs';
import {
  extractPullRequestAuditTarget,
  formatPullRequestCommentMarkdown,
  postPullRequestVerdictComment,
  publishGitHubCheckRun,
  verifyGitHubWebhookSignature,
} from '../githubWebhook.mjs';
import {
  checkDistributedRateLimit,
  createServiceCircuitBreaker,
  createTtlCache,
} from '../infraResilience.mjs';
import {
  resolveClientIp,
  resolveWorkerAuthScope,
  resolveWorkerSecretFromEnv,
} from '../kmsVault.mjs';
import {
  HttpInputError,
  allowlistAuditOptions,
  isValidUuid,
  parseJsonObject,
  safeDecodeUriComponent,
  sanitizeHostHeader,
  sanitizeProjectInput,
  validateAttributionInput,
  validateBaselineInput,
  validateBillingCheckoutInput,
  validateBillingPortalInput,
  validateDefectDispositionInput,
  validateShareCreateInput,
} from '../requestValidation.mjs';
import { safeOutboundFetch, validateCrawlTargetNetworkSafe } from '../networkGuard.mjs';
import { runScheduledAudits } from '../scheduler.mjs';
import {
  buildSupabaseServiceConfig,
  consumeOrgMonthlyQuota,
  getOrgBillingStatus,
  listScheduledProjectsFromSupabase,
  recordAuditLog,
  upsertOrgSubscription,
} from '../supabaseStore.mjs';
import { streamJobEventsNdjson, streamJobEventsSse } from './sse.mjs';
import { createBackendTelemetry, resolveOrCreateTraceId } from '../telemetry/observability.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');

/**
 * @param {http.IncomingMessage} req
 * @param {number} [limitBytes]
 * @returns {Promise<Buffer>}
 */
function readRawBody(req, limitBytes = 5_000_000) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (/** @type {Buffer | string} */ chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limitBytes) {
        settled = true;
        req.destroy();
        reject(new HttpInputError(413, `Request payload exceeds ${limitBytes} byte limit.`));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/**
 * Applies defensive baseline HTTP security headers to every control-plane response.
 *
 * @param {http.ServerResponse} res
 * @param {http.IncomingMessage} req
 * @param {Record<string, string | undefined>} env
 */
function applySecurityHeaders(res, req, env) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

const GZIP_JSON_THRESHOLD_BYTES = 1024;

/**
 * Serializes JSON responses and applies fast gzip compression for large payloads (>= 1KB)
 * whenever the HTTP client negotiates `Accept-Encoding: gzip`.
 *
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} data
 */
function sendJson(res, statusCode, data) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  if (!res.hasHeader('Cache-Control')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  const payload = JSON.stringify(data);
  const acceptEncoding = String(/** @type {any} */ (res).req?.headers?.['accept-encoding'] || '');
  if (payload.length >= GZIP_JSON_THRESHOLD_BYTES && /\bgzip\b/i.test(acceptEncoding)) {
    try {
      const compressed = zlib.gzipSync(payload, { level: 4 });
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Encoding', 'gzip');
      res.end(compressed);
      return;
    } catch {
      // Fallback cleanly to uncompressed JSON response
    }
  }
  res.end(payload);
}

/**
 * Parses job subpaths for both `/jobs/...` and `/api/jobs/...`.
 *
 * @param {string} pathname
 * @returns {{ jobId: string; action: 'status' | 'events' | 'stream' | 'cancel' } | null}
 */
function parseJobRoute(pathname) {
  let sub;
  if (pathname.startsWith('/api/jobs/')) {
    sub = pathname.slice('/api/jobs/'.length);
  } else if (pathname.startsWith('/jobs/')) {
    sub = pathname.slice('/jobs/'.length);
  } else {
    return null;
  }
  if (!sub) return null;
  if (sub.endsWith('/events')) {
    const jobId = safeDecodeUriComponent(sub.slice(0, -'/events'.length));
    return jobId ? { jobId, action: 'events' } : null;
  }
  if (sub.endsWith('/stream')) {
    const jobId = safeDecodeUriComponent(sub.slice(0, -'/stream'.length));
    return jobId ? { jobId, action: 'stream' } : null;
  }
  if (sub.endsWith('/cancel')) {
    const jobId = safeDecodeUriComponent(sub.slice(0, -'/cancel'.length));
    return jobId ? { jobId, action: 'cancel' } : null;
  }
  if (sub.includes('/')) return null;
  const jobId = safeDecodeUriComponent(sub);
  return jobId ? { jobId, action: 'status' } : null;
}

/**
 * Creates the stateless QAForge Control Plane HTTP server.
 * Handles auth, rate limiting, SSRF validation, enqueue (`idempotency_key`),
 * cross-pod SSE log replay/streaming, cooperative cancel, billing, and webhooks.
 * Stores ZERO job state in memory and never serves local disk files.
 *
 * @param {{
 *   engine: any;
 *   broker?: import('../broker/index.mjs').Broker | null;
 *   pool?: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> } | null;
 *   env?: Record<string, string | undefined>;
 *   telemetry?: any;
 *   rateBuckets?: Map<string, any>;
 * }} options
 */
export function createControlServer(options) {
  const engine = options.engine;
  const broker = options.broker ?? null;
  const pgPool = options.pool ?? broker?.pool ?? null;
  const env = options.env || process.env;
  const telemetry = options.telemetry || createBackendTelemetry();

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
  const rateBuckets = options.rateBuckets || new Map();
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
  let draining = false;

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
   * Reserves Compute Units (or legacy monthly quota via Supabase RPC) with fail-closed behavior.
   * Never silently allows execution when the backing metering store errors.
   *
   * @param {{
   *   orgId?: string;
   *   reservationId?: string;
   *   estimatedUnits?: number;
   *   reason?: string;
   *   metadata?: Record<string, any>;
   * }} params
   */
  const reserveQuotaOrUnits = async (params) => {
    const orgId = params.orgId?.trim();
    if (!orgId) {
      return { allowed: true, backend: 'none', reservationId: params.reservationId || '' };
    }
    const units = Math.max(1, Math.floor(Number(params.estimatedUnits ?? 1)));
    const reservationId = params.reservationId || crypto.randomUUID();

    if (pgPool && isValidUuid(orgId)) {
      try {
        const resQuota = await reserveOrgComputeUnits(pgPool, {
          orgId,
          jobId: reservationId,
          estimatedUnits: units,
          reason: params.reason || 'audit_enqueue',
          metadata: params.metadata,
        });
        billingStatusCache.invalidate(`billing:${orgId}`);
        if (!resQuota.allowed) {
          return {
            allowed: false,
            statusCode: 429,
            error: `Monthly Compute-Unit quota exceeded (${resQuota.runsUsed + resQuota.reservedTotal}/${resQuota.monthlyLimit}). Upgrade to continue.`,
            runsUsed: resQuota.runsUsed,
            reservedTotal: resQuota.reservedTotal,
            monthlyLimit: resQuota.monthlyLimit,
            planTier: resQuota.planTier,
          };
        }
        return {
          allowed: true,
          backend: 'pg_ledger',
          reservationId,
          estimatedUnits: units,
          runsUsed: resQuota.runsUsed,
          monthlyLimit: resQuota.monthlyLimit,
          planTier: resQuota.planTier,
        };
      } catch {
        return {
          allowed: false,
          statusCode: 503,
          error: 'Quota metering service temporarily unavailable; failing closed.',
        };
      }
    }

    if (supabaseCfg) {
      try {
        const q = await supabaseBreaker.execute(() => consumeOrgMonthlyQuota(supabaseCfg, orgId));
        billingStatusCache.invalidate(`billing:${orgId}`);
        if (!q.allowed) {
          return {
            allowed: false,
            statusCode: 429,
            error: `Monthly plan quota exceeded (${q.runsUsed}/${q.monthlyLimit}). Upgrade to continue.`,
            runsUsed: q.runsUsed,
            monthlyLimit: q.monthlyLimit,
            planTier: q.planTier,
          };
        }
        return {
          allowed: true,
          backend: 'supabase_rpc',
          reservationId,
          estimatedUnits: 1,
          runsUsed: q.runsUsed,
          monthlyLimit: q.monthlyLimit,
          planTier: q.planTier,
        };
      } catch {
        return {
          allowed: false,
          statusCode: 503,
          error: 'Quota verification service temporarily unavailable; failing closed.',
        };
      }
    }

    return { allowed: true, backend: 'none', reservationId };
  };

  /**
   * @param {{ orgId?: string; reservationId?: string; actualUnits?: number; backend?: string }} params
   */
  const settleSyncQuotaOrUnits = async (params) => {
    if (params.backend !== 'pg_ledger' || !pgPool || !params.orgId || !params.reservationId) {
      return;
    }
    if (!isValidUuid(params.orgId)) return;
    await settleOrgComputeUnits(pgPool, {
      orgId: params.orgId,
      jobId: params.reservationId,
      actualUnits: params.actualUnits ?? 1,
    }).catch(() => {});
    billingStatusCache.invalidate(`billing:${params.orgId}`);
  };

  /**
   * @param {{ orgId?: string; reservationId?: string; backend?: string; reason?: string }} params
   */
  const releaseSyncQuotaOrUnits = async (params) => {
    if (params.backend !== 'pg_ledger' || !pgPool || !params.orgId || !params.reservationId) {
      return;
    }
    if (!isValidUuid(params.orgId)) return;
    await releaseOrgComputeUnits(pgPool, {
      orgId: params.orgId,
      jobId: params.reservationId,
      reason: params.reason || 'released',
    }).catch(() => {});
    billingStatusCache.invalidate(`billing:${params.orgId}`);
  };

  /**
   * Resolves organization & project UUIDs from request payloads, `projects.github_repo`, or defaults.
   *
   * @param {{ payload?: any; repoFullName?: string; project?: any }} ctx
   */
  const resolveOrgAndProjectIds = async (ctx) => {
    let orgId =
      typeof ctx.payload?.orgId === 'string' && ctx.payload.orgId.trim()
        ? ctx.payload.orgId.trim()
        : typeof ctx.payload?.org_id === 'string' && ctx.payload.org_id.trim()
          ? ctx.payload.org_id.trim()
          : ctx.project?.orgId || env.QAFORGE_DEFAULT_ORG_ID;
    let projectId =
      typeof ctx.payload?.projectId === 'string' && ctx.payload.projectId.trim()
        ? ctx.payload.projectId.trim()
        : typeof ctx.payload?.project_id === 'string' && ctx.payload.project_id.trim()
          ? ctx.payload.project_id.trim()
          : ctx.project?.id || env.QAFORGE_DEFAULT_PROJECT_ID;

    if ((!isValidUuid(orgId) || !isValidUuid(projectId)) && pgPool && ctx.repoFullName) {
      const row = await pgPool
        .query(
          `SELECT id, org_id FROM projects WHERE github_repo = $1 ORDER BY updated_at DESC LIMIT 1`,
          [ctx.repoFullName]
        )
        .catch(() => ({ rows: [] }));
      if (row.rows[0]) {
        orgId = isValidUuid(orgId) ? orgId : String(row.rows[0].org_id);
        projectId = isValidUuid(projectId) ? projectId : String(row.rows[0].id);
      }
    }
    return {
      orgId: orgId ? String(orgId).trim() : undefined,
      projectId: projectId ? String(projectId).trim() : undefined,
    };
  };

  /**
   * Uploads synchronous audit artifacts to R2 when configured; otherwise leaves encoded payloads
   * untouched rather than persisting local disk files outside `scratch.mjs`.
   *
   * @param {any} run
   */
  const persistRunR2Only = async (run) => {
    auditsTotalCount += 1;
    verifiedDefectsTotalCount += Number(run?.defectsCount || 0);
    let finalRun = run;
    const r2Config =
      typeof engine.buildR2ConfigFromEnv === 'function' ? engine.buildR2ConfigFromEnv(env) : null;
    if (r2Config && typeof engine.uploadRunArtifactsToR2 === 'function') {
      const uploaded = await engine.uploadRunArtifactsToR2({ run, config: r2Config });
      finalRun = uploaded.run;
    }
    if (pgPool && engine.isFeatureEnabled?.('FF_ANALYTICS', env) && finalRun?.projectId) {
      await recordRunToAnalyticsTables(pgPool, {
        projectId: finalRun.projectId,
        run: finalRun,
        engine,
      }).catch(() => {});
    }
    return finalRun;
  };

  /**
   * Executes a quota-enforced scheduled batch across validated target projects.
   *
   * @param {any[]} projects
   */
  const executeScheduledProjectBatch = async (projects) => {
    const safeProjects = [];
    /** @type {string[]} */
    const skippedQuotaProjectIds = [];
    /** @type {Map<string, any>} */
    const quotaReservations = new Map();

    for (const p of projects) {
      if (!p?.baseUrl) continue;
      const sanitized = sanitizeProjectInput(p);
      const safety = await assertSafeTargetUrl(sanitized.baseUrl);
      if (!safety.valid) continue;
      if (sanitized.orgId) {
        const q = await reserveQuotaOrUnits({
          orgId: sanitized.orgId,
          estimatedUnits: estimateAuditComputeUnits({}).estimatedUnits,
          reason: 'cron_nightly',
          metadata: { projectId: sanitized.id },
        });
        if (!q.allowed) {
          skippedQuotaProjectIds.push(sanitized.id);
          continue;
        }
        quotaReservations.set(sanitized.id, q);
      }
      safeProjects.push(sanitized);
    }

    const workerSecret = resolveWorkerSecretFromEnv(env);
    const summary = await runScheduledAudits({
      projects: safeProjects,
      runAuditFn: async (/** @type {any} */ proj, /** @type {{ triggerType: string }} */ opts) => {
        const q = quotaReservations.get(proj.id);
        try {
          const guarded = applyPlanExecutionGuardrails(q?.planTier || 'growth', opts, env);
          const run = await engine.runPlaywrightAudit(proj, {
            ...guarded,
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          if (q && proj.orgId) {
            await settleSyncQuotaOrUnits({
              orgId: proj.orgId,
              reservationId: q.reservationId,
              backend: q.backend,
              actualUnits: calculateActualComputeUnits(run),
            });
            quotaReservations.delete(proj.id);
          }
          return run;
        } catch (err) {
          if (q && proj.orgId) {
            await releaseSyncQuotaOrUnits({
              orgId: proj.orgId,
              reservationId: q.reservationId,
              backend: q.backend,
              reason: 'cron_project_failed',
            });
            quotaReservations.delete(proj.id);
          }
          throw err;
        }
      },
      persistArtifactsFn: (/** @type {any} */ run) => persistRunR2Only(run),
      notifySlackFn: ({ webhookUrl, defect, project }) =>
        engine.dispatchSlackAlert({ webhookUrl, defect, project }),
    });

    return { ...summary, skippedQuotaProjectIds };
  };

  const server = http.createServer(async (req, res) => {
    applySecurityHeaders(res, req, env);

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
      'Content-Type, Authorization, X-QAForge-Secret, X-Hub-Signature-256, X-GitHub-Event, Stripe-Signature, Last-Event-ID, Idempotency-Key'
    );

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let reqUrl;
    try {
      const safeHost = sanitizeHostHeader(req.headers.host);
      reqUrl = new URL(req.url || '/', `http://${safeHost}`);
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL.' });
      return;
    }
    const origin = `${reqUrl.protocol}//${reqUrl.host}`;
    const clientIp = resolveClientIp(req.headers, req.socket?.remoteAddress, env);

    try {
      if (req.method === 'GET' && reqUrl.pathname === '/metrics') {
        const queuedCount = broker ? await broker.getQueueDepth().catch(() => 0) : 0;
        const openBreakers = [supabaseBreaker, githubBreaker, slackBreaker, redisBreaker].filter(
          (b) => b.getSnapshot().state === 'OPEN'
        ).length;
        const slo = telemetry.snapshot();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        res.end(
          [
            `# TYPE qaforge_audits_active gauge`,
            `qaforge_audits_active ${activeAudits}`,
            `# TYPE qaforge_jobs_queued gauge`,
            `qaforge_jobs_queued ${queuedCount}`,
            `# TYPE qaforge_audits_total counter`,
            `qaforge_audits_total ${auditsTotalCount}`,
            `# TYPE qaforge_defects_verified_total counter`,
            `qaforge_defects_verified_total ${verifiedDefectsTotalCount}`,
            `# TYPE qaforge_cache_entries gauge`,
            `qaforge_cache_entries ${billingStatusCache.size()}`,
            `# TYPE qaforge_circuit_breaker_open gauge`,
            `qaforge_circuit_breaker_open ${openBreakers}`,
            `# TYPE qaforge_warm_pool_hit_ratio gauge`,
            `qaforge_warm_pool_hit_ratio ${slo.warmPoolHitRatio}`,
            `# TYPE qaforge_queue_wait_ms_p95 gauge`,
            `qaforge_queue_wait_ms_p95 ${slo.slo.queueWait.p95Ms}`,
            `# TYPE qaforge_startup_ms_p95 gauge`,
            `qaforge_startup_ms_p95 ${slo.slo.startup.p95Ms}`,
            `# TYPE qaforge_artifact_dedup_hits_total counter`,
            `qaforge_artifact_dedup_hits_total ${slo.counters.artifactDedupHitsTotal}`,
            `# TYPE qaforge_backpressure_rejections_total counter`,
            `qaforge_backpressure_rejections_total ${slo.counters.backpressureRejectionsTotal}`,
            '',
          ].join('\n')
        );
        return;
      }

      if (
        req.method === 'GET' &&
        (reqUrl.pathname === '/health' ||
          reqUrl.pathname === '/api/health' ||
          reqUrl.pathname === '/readyz')
      ) {
        let dbReachable = pgPool ? false : 'unconfigured';
        if (pgPool && typeof pgPool.query === 'function') {
          let probeTimer;
          try {
            await Promise.race([
              pgPool.query('SELECT 1'),
              new Promise((_, reject) => {
                probeTimer = setTimeout(() => reject(new Error('DB health probe timeout')), 1500);
              }),
            ]);
            dbReachable = true;
          } catch {
            dbReachable = false;
          } finally {
            if (probeTimer) clearTimeout(probeTimer);
          }
        }
        const isReady = !draining && (dbReachable === 'unconfigured' || dbReachable === true);
        const healthScope = resolveWorkerAuthScope(req.headers, env);
        const baseHealth = {
          ok: isReady,
          ready: isReady,
          draining,
          dbReachable,
          service: 'qaforge-worker',
          role: env.QAFORGE_ROLE || 'all',
          version: '2.0.0',
          distributedEnabled: env.QAFORGE_FF_DISTRIBUTED === 'true',
          launchMode: env.STRIPE_SECRET_KEY?.trim() ? 'paid-stripe' : 'limited-early-access',
        };
        if (healthScope !== null) {
          const queuedCount = broker ? await broker.getQueueDepth().catch(() => 0) : 0;
          sendJson(res, !isReady ? 503 : 200, {
            ...baseHealth,
            instanceId,
            activeAudits,
            maxConcurrentAudits,
            queuedJobs: queuedCount,
            brokerBackend: broker
              ? env.REDIS_URL
                ? 'redis-streams+postgres'
                : 'postgres'
              : 'none',
            rateLimiterBackend: redisUrl && redisToken ? 'redis' : 'memory',
            circuitBreakers: {
              supabase: supabaseBreaker.getSnapshot().state,
              github: githubBreaker.getSnapshot().state,
              slack: slackBreaker.getSnapshot().state,
              redis: redisBreaker.getSnapshot().state,
            },
            r2Configured: Boolean(engine.buildR2ConfigFromEnv?.(env)),
            supabaseConfigured: Boolean(supabaseCfg || broker),
            stripeConfigured: Boolean(env.STRIPE_SECRET_KEY),
            geminiVisionConfigured: Boolean(env.GEMINI_API_KEY),
          });
          return;
        }
        sendJson(res, !isReady ? 503 : 200, baseHealth);
        return;
      }

      const isPublicShareGet = req.method === 'GET' && reqUrl.pathname.startsWith('/api/share/');
      const rateStatus = await checkDistributedRateLimit({
        memoryBuckets: rateBuckets,
        clientKey: isPublicShareGet ? `share:${clientIp}` : clientIp,
        limit: isPublicShareGet ? 60 : Number(env.QAFORGE_RATE_LIMIT_PER_MIN || 30),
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

      if (isPublicShareGet) {
        if (!engine.isFeatureEnabled?.('FF_SHARE', env)) {
          sendJson(res, 404, { error: 'Share link not found' });
          return;
        }
        res.setHeader('X-Robots-Tag', 'noindex');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Cache-Control', 'private, no-store');
        const r2Config =
          typeof engine.buildR2ConfigFromEnv === 'function'
            ? engine.buildR2ConfigFromEnv(env)
            : null;
        const tokenParam = safeDecodeUriComponent(reqUrl.pathname.slice('/api/share/'.length));
        if (!tokenParam || !pgPool || !r2Config) {
          sendJson(res, 404, { error: 'Share link not found' });
          return;
        }
        const resolved = await resolveShareLinkSnapshot({
          pool: pgPool,
          r2Config,
          engine,
          token: tokenParam,
        });
        sendJson(res, resolved.status, resolved.body);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/attribution') {
        const rawBody = await readRawBody(req, 16_384);
        const body = validateAttributionInput(parseJsonObject(rawBody));
        if (pgPool && body.defectIdHash) {
          await pgPool
            .query(
              `INSERT INTO share_signup_attributions (ref_source, defect_id_hash) VALUES ($1, $2)`,
              [body.ref, body.defectIdHash]
            )
            .catch(() => {});
        }
        sendJson(res, 200, { recorded: Boolean(body.defectIdHash) });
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
        const rawDelivery = req.headers['x-github-delivery'];
        const deliveryId = Array.isArray(rawDelivery) ? rawDelivery[0] : rawDelivery;
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');

        if (engine.isFeatureEnabled?.('FF_DEPLOYMENTS', env) && eventName === 'deployment_status') {
          /** @type {Array<{ type: string; reason: string; url: string; repoFullName: string }>} */
          const securityRejections = [];
          const depOutcome = await handleDeploymentStatusWebhook({
            pool: pgPool,
            broker,
            engine,
            deliveryId,
            payload,
            defaultOrgId: env.QAFORGE_DEFAULT_ORG_ID,
            defaultProjectId: env.QAFORGE_DEFAULT_PROJECT_ID,
            assertSafeTargetUrl,
            onBeforeEnqueue: async ({ orgId, projectId, spec: depSpec }) => {
              const reservationId = crypto.randomUUID();
              const est = estimateAuditComputeUnits({});
              const q = await reserveQuotaOrUnits({
                orgId,
                reservationId,
                estimatedUnits: est.estimatedUnits,
                reason: 'github_deployment_status',
                metadata: { projectId, idempotencyKey: depSpec.idempotencyKey },
              });
              if (!q.allowed) {
                return {
                  allowed: false,
                  statusCode: q.statusCode ?? 429,
                  error: q.error,
                };
              }
              return {
                allowed: true,
                reservationId,
                release: (reason) =>
                  releaseSyncQuotaOrUnits({
                    orgId,
                    reservationId,
                    backend: q.backend,
                    reason,
                  }),
              };
            },
            onSecurityRejection: async (evt) => {
              securityRejections.push(evt);
              if (supabaseCfg && (payload?.org_id || env.QAFORGE_DEFAULT_ORG_ID)) {
                await recordAuditLog(supabaseCfg, {
                  orgId: payload?.org_id || env.QAFORGE_DEFAULT_ORG_ID,
                  action: evt.type,
                  resourceType: 'deployment_status',
                  resourceId: evt.repoFullName,
                  metadata: {
                    reason: evt.reason,
                    url: engine.scrubStringSecrets?.(evt.url) || evt.url,
                  },
                }).catch(() => {});
              }
            },
          });

          if (
            depOutcome.statusCode !== 200 ||
            depOutcome.body?.queued ||
            depOutcome.body?.duplicate
          ) {
            sendJson(res, depOutcome.statusCode, depOutcome.body);
            return;
          }

          // Synchronous execution fallback when running single-node webhook without queued org/project IDs
          const spec = depOutcome.body.spec;
          if (!spec) {
            sendJson(res, 202, depOutcome.body);
            return;
          }
          if (activeAudits >= maxConcurrentAudits) {
            sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
            return;
          }
          activeAudits += 1;
          try {
            const workerSecret = resolveWorkerSecretFromEnv(env);
            let run = await engine.runPlaywrightAudit(spec.project, {
              triggerType: spec.triggerType,
              environment: spec.environment,
              workerSecret,
              allowPrivateTargets,
              geminiApiKey: env.GEMINI_API_KEY,
            });
            run = { ...run, environment: spec.environment };
            run = await persistRunR2Only(run);

            if (pgPool && depOutcome.body.fixProposalId) {
              const verifiedDefects = (run.defects || []).filter(
                (/** @type {any} */ d) => d.verificationStatus === 'VERIFIED_DEFECT'
              );
              const reverifyStatus = verifiedDefects.length === 0 ? 'passed' : 'failed';
              await pgPool
                .query(`UPDATE fix_proposals SET reverify_status = $1 WHERE id = $2::uuid`, [
                  reverifyStatus,
                  depOutcome.body.fixProposalId,
                ])
                .catch(() => {});
            }

            let checkRunPublished = false;
            if (spec.repoFullName && spec.headSha && env.GITHUB_TOKEN) {
              const checkRes = await publishGitHubCheckRun({
                repo: spec.repoFullName,
                headSha: spec.headSha,
                run,
                targetUrl: spec.project.baseUrl,
                token: env.GITHUB_TOKEN,
              });
              checkRunPublished = checkRes.published;
            }
            sendJson(res, 200, {
              ...run,
              environment: spec.environment,
              idempotencyKey: spec.idempotencyKey,
              checkRunPublished,
              securityRejections,
            });
          } finally {
            activeAudits = Math.max(0, activeAudits - 1);
          }
          return;
        }

        if (engine.isFeatureEnabled?.('FF_DEPLOYMENTS', env) && deliveryId) {
          const dedupe = await recordWebhookDeliveryIfNew(pgPool, {
            deliveryId,
            eventName,
            repoFullName: payload?.repository?.full_name,
            action: payload?.action,
          });
          if (dedupe.isDuplicate) {
            sendJson(res, 200, { ok: true, duplicate: true, noop: true, deliveryId });
            return;
          }
        }

        const target = extractPullRequestAuditTarget(eventName, payload);
        if (!target) {
          sendJson(res, 202, {
            accepted: false,
            reason: 'No preview URL or actionable PR event',
          });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(target.project.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }

        const resolvedPr = await resolveOrgAndProjectIds({
          payload,
          repoFullName: target.repoFullName,
          project: target.project,
        });
        const prOrgId =
          resolvedPr.orgId && isValidUuid(resolvedPr.orgId) ? resolvedPr.orgId : undefined;
        const prProjectId =
          resolvedPr.projectId && isValidUuid(resolvedPr.projectId)
            ? resolvedPr.projectId
            : undefined;
        const prIdemKey = target.repoFullName
          ? `${target.repoFullName}:${target.headSha || target.prNumber || 'pr'}:pr`
          : undefined;

        // Async queue-first path in distributed mode (prevents GitHub webhook HTTP timeouts)
        if (broker && prOrgId && prProjectId) {
          if (prIdemKey && typeof broker.getJobByIdempotencyKey === 'function') {
            const existingPrJobId = await broker
              .getJobByIdempotencyKey(prIdemKey)
              .catch(() => null);
            if (existingPrJobId) {
              sendJson(res, 202, {
                accepted: true,
                queued: true,
                deduped: true,
                jobId: existingPrJobId,
                idempotencyKey: prIdemKey,
              });
              return;
            }
          }

          const prReservationId = crypto.randomUUID();
          const prEstimate = estimateAuditComputeUnits({});
          const prQuota = await reserveQuotaOrUnits({
            orgId: prOrgId,
            reservationId: prReservationId,
            estimatedUnits: prEstimate.estimatedUnits,
            reason: 'github_pull_request',
            metadata: {
              projectId: prProjectId,
              prNumber: target.prNumber,
              headSha: target.headSha,
            },
          });
          if (!prQuota.allowed) {
            sendJson(res, prQuota.statusCode ?? 429, {
              error: prQuota.error || 'Monthly quota exceeded.',
            });
            return;
          }

          const prOptions = applyPlanExecutionGuardrails(
            prQuota.planTier || 'growth',
            {
              triggerType: target.triggerType,
              environment: 'pr',
              repoFullName: target.repoFullName,
              prNumber: target.prNumber,
              prHeadBranch: target.prHeadBranch,
              headSha: target.headSha,
            },
            env
          );

          let enqueued;
          try {
            enqueued = await broker.enqueue({
              jobId: prReservationId,
              orgId: prOrgId,
              projectId: prProjectId,
              project: { ...target.project, id: prProjectId, orgId: prOrgId },
              options: prOptions,
              triggerType: target.triggerType,
              idempotencyKey: prIdemKey,
            });
          } catch (err) {
            await releaseSyncQuotaOrUnits({
              orgId: prOrgId,
              reservationId: prReservationId,
              backend: prQuota.backend,
              reason: 'pr_enqueue_error',
            });
            throw err;
          }

          if (enqueued.deduped || enqueued.backpressured) {
            await releaseSyncQuotaOrUnits({
              orgId: prOrgId,
              reservationId: prReservationId,
              backend: prQuota.backend,
              reason: enqueued.deduped ? 'pr_enqueue_deduped' : 'pr_backpressured',
            });
          }
          if (enqueued.backpressured) {
            res.setHeader('Retry-After', String(enqueued.retryAfterSec ?? 15));
            sendJson(res, 429, {
              error: `Organization queue saturation limit reached (${enqueued.queuedForOrg}/${enqueued.limit} queued). Retry later.`,
              backpressured: true,
              retryAfterSec: enqueued.retryAfterSec ?? 15,
            });
            return;
          }

          sendJson(res, 202, {
            accepted: true,
            queued: true,
            deduped: enqueued.deduped,
            jobId: enqueued.jobId,
            idempotencyKey: prIdemKey,
          });
          return;
        }

        const syncPrQuota = prOrgId
          ? await reserveQuotaOrUnits({
              orgId: prOrgId,
              estimatedUnits: estimateAuditComputeUnits({}).estimatedUnits,
              reason: 'github_pull_request_sync',
            })
          : { allowed: true, backend: 'none', reservationId: '' };
        if (!syncPrQuota.allowed) {
          sendJson(res, syncPrQuota.statusCode ?? 429, {
            error: syncPrQuota.error || 'Monthly quota exceeded.',
          });
          return;
        }

        if (activeAudits >= maxConcurrentAudits) {
          await releaseSyncQuotaOrUnits({
            orgId: prOrgId,
            reservationId: syncPrQuota.reservationId,
            backend: syncPrQuota.backend,
            reason: 'sync_concurrency_full',
          });
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        activeAudits += 1;
        let syncPrSettled = false;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env);
          const prAuditOpts = applyPlanExecutionGuardrails(
            syncPrQuota.planTier || 'growth',
            { triggerType: target.triggerType },
            env
          );
          let run = await engine.runPlaywrightAudit(target.project, {
            ...prAuditOpts,
            triggerType: target.triggerType,
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          run = await persistRunR2Only(run);
          await settleSyncQuotaOrUnits({
            orgId: prOrgId,
            reservationId: syncPrQuota.reservationId,
            backend: syncPrQuota.backend,
            actualUnits: calculateActualComputeUnits(run),
          });
          syncPrSettled = true;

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
          if (!syncPrSettled) {
            await releaseSyncQuotaOrUnits({
              orgId: prOrgId,
              reservationId: syncPrQuota.reservationId,
              backend: syncPrQuota.backend,
              reason: 'sync_pr_failed',
            });
          }
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      const authScope = resolveWorkerAuthScope(req.headers, env);
      if (authScope === null) {
        sendJson(res, 401, { error: 'Unauthorized worker request' });
        return;
      }
      const isPrivilegedScope =
        authScope === 'admin' || authScope === 'api_key' || authScope === 'dev_open';

      // Live Backend SLO & Pool Telemetry Endpoint
      if (req.method === 'GET' && reqUrl.pathname === '/api/slo') {
        const queuedCount = broker ? await broker.getQueueDepth().catch(() => 0) : 0;
        sendJson(res, 200, {
          ok: true,
          instanceId,
          queuedJobs: queuedCount,
          activeAudits,
          ...telemetry.snapshot(),
          browserPool: engine.sharedBrowserPool?.getStats?.() ?? null,
          setupCache: engine.sharedCrawlSetupCache?.getStats?.() ?? null,
        });
        return;
      }

      // Keyset cursor-paginated job listing per org (`O(log N)` composite index scan)
      if (
        req.method === 'GET' &&
        (reqUrl.pathname === '/jobs' || reqUrl.pathname === '/api/jobs')
      ) {
        if (!broker || typeof broker.listJobsByOrg !== 'function') {
          sendJson(res, 503, { error: 'Durable job broker is not configured.' });
          return;
        }
        const orgId = reqUrl.searchParams.get('orgId')?.trim() || '';
        if (!isValidUuid(orgId)) {
          sendJson(res, 400, { error: 'Valid orgId query parameter is required.' });
          return;
        }
        const limit = Number(reqUrl.searchParams.get('limit') || 25);
        const cursor = reqUrl.searchParams.get('cursor')?.trim() || null;
        const status = reqUrl.searchParams.get('status')?.trim() || undefined;
        const page = await broker.listJobsByOrg({ orgId, limit, cursor, status });
        sendJson(res, 200, page);
        return;
      }

      // Async Durable Job Queue routes (/jobs, /api/jobs, /api/jobs/:id/events, /jobs/:id/stream, /cancel)
      if (
        req.method === 'POST' &&
        (reqUrl.pathname === '/jobs' || reqUrl.pathname === '/api/jobs')
      ) {
        if (!broker) {
          sendJson(res, 503, {
            error: 'Durable job broker is not configured (set DATABASE_URL).',
          });
          return;
        }
        const traceId = resolveOrCreateTraceId(req.headers['x-trace-id']);
        const rawBody = await readRawBody(req);
        const payload = parseJsonObject(rawBody);
        const cleanProject = sanitizeProjectInput(payload.project);
        const cleanOptions = allowlistAuditOptions(payload.options);
        const targetSafety = await assertSafeTargetUrl(cleanProject.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const orgId =
          typeof payload.orgId === 'string' && payload.orgId.trim()
            ? payload.orgId.trim()
            : cleanProject.orgId;
        const projectId =
          typeof payload.projectId === 'string' && payload.projectId.trim()
            ? payload.projectId.trim()
            : cleanProject.id;
        if (!orgId || !projectId) {
          sendJson(res, 400, { error: 'Missing orgId or projectId for durable enqueue' });
          return;
        }
        const headerIdem = req.headers['idempotency-key'];
        const rawIdem =
          (typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim()) ||
          (Array.isArray(headerIdem) ? headerIdem[0] : headerIdem) ||
          undefined;
        const idempotencyKey = rawIdem ? String(rawIdem).trim().slice(0, 160) : undefined;

        if (idempotencyKey && typeof broker.getJobByIdempotencyKey === 'function') {
          const existingJobId = await broker
            .getJobByIdempotencyKey(idempotencyKey)
            .catch(() => null);
          if (existingJobId) {
            res.setHeader('X-Trace-Id', traceId);
            sendJson(res, 202, {
              jobId: existingJobId,
              deduped: true,
              traceId,
              status: 'queued',
              pollUrl: `${origin}/jobs/${existingJobId}`,
              streamUrl: `${origin}/jobs/${existingJobId}/stream`,
              eventsUrl: `${origin}/api/jobs/${existingJobId}/events`,
              cancelUrl: `${origin}/api/jobs/${existingJobId}/cancel`,
            });
            return;
          }
        }

        const est = estimateAuditComputeUnits(cleanOptions);
        const reservationId = crypto.randomUUID();
        const quota = await reserveQuotaOrUnits({
          orgId,
          reservationId,
          estimatedUnits: est.estimatedUnits,
          reason: 'api_jobs_enqueue',
          metadata: { projectId, breakdown: est.breakdown },
        });
        if (!quota.allowed) {
          sendJson(res, quota.statusCode ?? 429, {
            error:
              quota.error ||
              `Monthly plan quota exceeded (${quota.runsUsed}/${quota.monthlyLimit}). Upgrade to continue.`,
          });
          return;
        }
        const guardedOptions = applyPlanExecutionGuardrails(
          quota.planTier || 'growth',
          cleanOptions,
          env
        );
        const priority =
          typeof payload.priority === 'number' && Number.isFinite(payload.priority)
            ? Math.max(0, Math.min(1000, Math.floor(payload.priority)))
            : 100;
        const maxAttempts =
          typeof payload.maxAttempts === 'number' && Number.isFinite(payload.maxAttempts)
            ? Math.max(1, Math.min(10, Math.floor(payload.maxAttempts)))
            : 3;

        let enqueued;
        try {
          enqueued = await broker.enqueue({
            jobId: reservationId,
            orgId,
            projectId,
            project: cleanProject,
            options: guardedOptions,
            triggerType: guardedOptions.triggerType || 'MANUAL',
            priority,
            maxAttempts,
            idempotencyKey,
            traceId,
          });
        } catch (err) {
          await releaseSyncQuotaOrUnits({
            orgId,
            reservationId,
            backend: quota.backend,
            reason: 'enqueue_exception',
          });
          throw err;
        }

        if (enqueued.deduped || enqueued.backpressured) {
          await releaseSyncQuotaOrUnits({
            orgId,
            reservationId,
            backend: quota.backend,
            reason: enqueued.deduped ? 'enqueue_deduped' : 'enqueue_backpressured',
          });
        }

        if (enqueued.backpressured) {
          res.setHeader('Retry-After', String(enqueued.retryAfterSec ?? 15));
          res.setHeader('X-Trace-Id', traceId);
          sendJson(res, 429, {
            error: `Organization queue saturation limit reached (${enqueued.queuedForOrg}/${enqueued.limit} queued). Retry later.`,
            backpressured: true,
            retryAfterSec: enqueued.retryAfterSec ?? 15,
            traceId,
          });
          return;
        }

        if (supabaseCfg && orgId && projectId) {
          await recordAuditLog(supabaseCfg, {
            orgId,
            action: 'audit.queued',
            resourceType: 'project',
            resourceId: projectId,
            metadata: { baseUrl: cleanProject.baseUrl, jobId: enqueued.jobId, traceId },
          }).catch(() => {});
        }

        res.setHeader('X-Trace-Id', traceId);
        sendJson(res, 202, {
          jobId: enqueued.jobId,
          deduped: enqueued.deduped,
          traceId,
          status: 'queued',
          pollUrl: `${origin}/jobs/${enqueued.jobId}`,
          streamUrl: `${origin}/jobs/${enqueued.jobId}/stream`,
          eventsUrl: `${origin}/api/jobs/${enqueued.jobId}/events`,
          cancelUrl: `${origin}/api/jobs/${enqueued.jobId}/cancel`,
        });
        return;
      }

      const jobRoute = parseJobRoute(reqUrl.pathname);
      if (jobRoute) {
        if (!broker) {
          sendJson(res, 503, { error: 'Durable job broker is not configured.' });
          return;
        }

        if (req.method === 'POST' && jobRoute.action === 'cancel') {
          const rawBody = await readRawBody(req, 32_768);
          const body = parseJsonObject(rawBody);
          const actorId = isValidUuid(body.actorId) ? body.actorId.trim() : null;
          const result = await broker.requestCancel(jobRoute.jobId, actorId);
          if (!result.found) {
            sendJson(res, 404, { error: 'Job not found' });
            return;
          }
          sendJson(res, 202, { jobId: jobRoute.jobId, cancelRequested: result.cancelRequested });
          return;
        }

        if (req.method === 'GET' && jobRoute.action === 'events') {
          await streamJobEventsSse({
            req,
            res,
            reqUrl,
            jobId: jobRoute.jobId,
            broker,
          });
          return;
        }

        if (req.method === 'GET' && jobRoute.action === 'stream') {
          await streamJobEventsNdjson({
            req,
            res,
            jobId: jobRoute.jobId,
            broker,
          });
          return;
        }

        if (req.method === 'GET' && jobRoute.action === 'status') {
          const job = await broker.getJob(jobRoute.jobId);
          if (!job) {
            sendJson(res, 404, { error: 'Job not found' });
            return;
          }
          sendJson(res, 200, job);
          return;
        }
      }

      if (req.method === 'POST' && reqUrl.pathname === '/audit') {
        const rawBody = await readRawBody(req);
        const payload = parseJsonObject(rawBody);
        const cleanProject = sanitizeProjectInput(payload.project);
        const cleanOptions = allowlistAuditOptions(payload.options);
        const targetSafety = await assertSafeTargetUrl(cleanProject.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const auditOrgId =
          typeof payload.orgId === 'string' && payload.orgId.trim()
            ? payload.orgId.trim()
            : cleanProject.orgId || env.QAFORGE_DEFAULT_ORG_ID;
        const est = estimateAuditComputeUnits(cleanOptions);
        const quota = await reserveQuotaOrUnits({
          orgId: auditOrgId,
          estimatedUnits: est.estimatedUnits,
          reason: 'sync_audit',
        });
        if (!quota.allowed) {
          sendJson(res, quota.statusCode ?? 429, {
            error:
              quota.error ||
              `Monthly plan quota exceeded (${quota.runsUsed}/${quota.monthlyLimit}). Upgrade to continue.`,
          });
          return;
        }
        if (monthlyRunLimit > 0 && auditsTotalCount >= monthlyRunLimit) {
          await releaseSyncQuotaOrUnits({
            orgId: auditOrgId,
            reservationId: quota.reservationId,
            backend: quota.backend,
            reason: 'early_access_cap_reached',
          });
          sendJson(res, 429, {
            error: `Early access capacity limit reached (${auditsTotalCount}/${monthlyRunLimit}).`,
          });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          await releaseSyncQuotaOrUnits({
            orgId: auditOrgId,
            reservationId: quota.reservationId,
            backend: quota.backend,
            reason: 'concurrency_cap_reached',
          });
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        const guardedOptions = applyPlanExecutionGuardrails(
          quota.planTier || 'growth',
          cleanOptions,
          env
        );
        activeAudits += 1;
        let settled = false;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(
            env,
            typeof payload.workerSecret === 'string' ? payload.workerSecret : undefined
          );
          let run = await engine.runPlaywrightAudit(cleanProject, {
            ...guardedOptions,
            reuseBrowserPool:
              guardedOptions.reuseBrowserPool ?? env.QAFORGE_BROWSER_POOL !== 'false',
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          run = await persistRunR2Only(run);
          await settleSyncQuotaOrUnits({
            orgId: auditOrgId,
            reservationId: quota.reservationId,
            backend: quota.backend,
            actualUnits: calculateActualComputeUnits(run),
          });
          settled = true;
          sendJson(res, 200, run);
        } finally {
          if (!settled) {
            await releaseSyncQuotaOrUnits({
              orgId: auditOrgId,
              reservationId: quota.reservationId,
              backend: quota.backend,
              reason: 'sync_audit_failed',
            });
          }
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/audit/stream') {
        const rawBody = await readRawBody(req);
        const payload = parseJsonObject(rawBody);
        const cleanProject = sanitizeProjectInput(payload.project);
        const cleanOptions = allowlistAuditOptions(payload.options);
        const targetSafety = await assertSafeTargetUrl(cleanProject.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const streamOrgId =
          typeof payload.orgId === 'string' && payload.orgId.trim()
            ? payload.orgId.trim()
            : cleanProject.orgId || env.QAFORGE_DEFAULT_ORG_ID;
        const est = estimateAuditComputeUnits(cleanOptions);
        const quota = await reserveQuotaOrUnits({
          orgId: streamOrgId,
          estimatedUnits: est.estimatedUnits,
          reason: 'stream_audit',
        });
        if (!quota.allowed) {
          sendJson(res, quota.statusCode ?? 429, {
            error:
              quota.error ||
              `Monthly plan quota exceeded (${quota.runsUsed}/${quota.monthlyLimit}). Upgrade to continue.`,
          });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          await releaseSyncQuotaOrUnits({
            orgId: streamOrgId,
            reservationId: quota.reservationId,
            backend: quota.backend,
            reason: 'stream_concurrency_full',
          });
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        const guardedOptions = applyPlanExecutionGuardrails(
          quota.planTier || 'growth',
          cleanOptions,
          env
        );
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');

        activeAudits += 1;
        let settled = false;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(
            env,
            typeof payload.workerSecret === 'string' ? payload.workerSecret : undefined
          );
          let run = await engine.runPlaywrightAudit(cleanProject, {
            ...guardedOptions,
            reuseBrowserPool:
              guardedOptions.reuseBrowserPool ?? env.QAFORGE_BROWSER_POOL !== 'false',
            workerSecret,
            allowPrivateTargets,
            geminiApiKey: env.GEMINI_API_KEY,
            onLog: (/** @type {string} */ line) => {
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'log', line })}\n`);
              }
            },
          });
          run = await persistRunR2Only(run);
          await settleSyncQuotaOrUnits({
            orgId: streamOrgId,
            reservationId: quota.reservationId,
            backend: quota.backend,
            actualUnits: calculateActualComputeUnits(run),
          });
          settled = true;
          if (!res.writableEnded) {
            res.write(`${JSON.stringify({ type: 'result', run })}\n`);
            res.end();
          }
        } catch (streamErr) {
          if (!res.writableEnded) {
            const safeStreamMsg =
              env.NODE_ENV === 'production'
                ? 'Audit stream execution failed'
                : streamErr instanceof Error
                  ? streamErr.message
                  : String(streamErr);
            res.write(`${JSON.stringify({ type: 'error', error: safeStreamMsg })}\n`);
            res.end();
          }
        } finally {
          if (!settled) {
            await releaseSyncQuotaOrUnits({
              orgId: streamOrgId,
              reservationId: quota.reservationId,
              backend: quota.backend,
              reason: 'stream_audit_failed',
            });
          }
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/replay-defect') {
        const rawBody = await readRawBody(req);
        const body = parseJsonObject(rawBody);
        const cleanProject = sanitizeProjectInput(body.project);
        if (!body.defect || typeof body.defect !== 'object' || Array.isArray(body.defect)) {
          sendJson(res, 400, { error: 'Missing project or defect payload' });
          return;
        }
        const targetSafety = await assertSafeTargetUrl(cleanProject.baseUrl);
        if (!targetSafety.valid) {
          sendJson(res, 400, { error: targetSafety.reason });
          return;
        }
        const replayOrgId =
          typeof body.orgId === 'string' && body.orgId.trim()
            ? body.orgId.trim()
            : cleanProject.orgId || env.QAFORGE_DEFAULT_ORG_ID;
        const quota = await reserveQuotaOrUnits({
          orgId: replayOrgId,
          estimatedUnits: 1,
          reason: 'replay_defect',
        });
        if (!quota.allowed) {
          sendJson(res, quota.statusCode ?? 429, {
            error:
              quota.error ||
              `Monthly plan quota exceeded (${quota.runsUsed}/${quota.monthlyLimit}). Upgrade to continue.`,
          });
          return;
        }
        const effectiveSecret = resolveWorkerSecretFromEnv(
          env,
          typeof body.workerSecret === 'string' ? body.workerSecret : undefined
        );
        let settled = false;
        try {
          const replayRes = await engine.replaySingleDefect(cleanProject, body.defect, {
            workerSecret: effectiveSecret,
            allowPrivateTargets,
            reuseBrowserPool: env.QAFORGE_BROWSER_POOL !== 'false',
          });
          await settleSyncQuotaOrUnits({
            orgId: replayOrgId,
            reservationId: quota.reservationId,
            backend: quota.backend,
            actualUnits: 1,
          });
          settled = true;
          sendJson(res, 200, replayRes);
        } finally {
          if (!settled) {
            await releaseSyncQuotaOrUnits({
              orgId: replayOrgId,
              reservationId: quota.reservationId,
              backend: quota.backend,
              reason: 'replay_defect_failed',
            });
          }
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/verify-spec') {
        if (!isPrivilegedScope) {
          sendJson(res, 403, { error: 'Forbidden for early-access invite scope.' });
          return;
        }
        if (env.NODE_ENV === 'production' && env.QAFORGE_SANDBOX_SPEC_RUNNER !== 'true') {
          sendJson(res, 403, {
            error:
              'Arbitrary .spec.ts execution on shared cloud workers requires QAFORGE_SANDBOX_SPEC_RUNNER=true inside an isolated sandbox container.',
          });
          return;
        }
        const rawBody = await readRawBody(req, 512_000);
        const { fileName, codeContent } = parseJsonObject(rawBody);
        if (!codeContent || typeof codeContent !== 'string') {
          sendJson(res, 400, { error: 'Missing codeContent' });
          return;
        }
        const verification = await engine.verifyPlaywrightSpecCode({
          fileName:
            typeof fileName === 'string' && fileName.trim() ? fileName : 'qaforge-verify.spec.ts',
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
        const cacheKey = `billing:${orgId}`;
        const cached = billingStatusCache.get(cacheKey);
        if (cached) {
          res.setHeader('X-Cache', 'HIT');
          sendJson(res, 200, cached);
          return;
        }
        if (pgPool && isValidUuid(orgId)) {
          const status = await getOrgBillingStatusSql(pgPool, orgId);
          billingStatusCache.set(cacheKey, status);
          res.setHeader('X-Cache', 'MISS');
          sendJson(res, 200, status);
          return;
        }
        if (!supabaseCfg) {
          sendJson(res, 200, {
            orgId,
            planTier: 'starter',
            status: 'active',
            runsUsedCurrentMonth: auditsTotalCount,
            reservedUnitsCurrentMonth: 0,
            monthlyRunLimit: monthlyRunLimit || 150,
            meteringUnit: 'compute_units',
          });
          return;
        }
        const status = await supabaseBreaker.execute(() => getOrgBillingStatus(supabaseCfg, orgId));
        billingStatusCache.set(cacheKey, status);
        res.setHeader('X-Cache', 'MISS');
        sendJson(res, 200, status);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/billing/checkout') {
        if (!isPrivilegedScope) {
          sendJson(res, 403, { error: 'Billing checkout requires admin or API key credentials.' });
          return;
        }
        const rawBody = await readRawBody(req, 32_768);
        const checkout = validateBillingCheckoutInput(
          parseJsonObject(rawBody),
          env.NODE_ENV !== 'production'
        );
        const stripeSecret = env.STRIPE_SECRET_KEY?.trim();
        const priceId = resolveStripePriceId(checkout.planTier, env);
        if (!stripeSecret || !priceId) {
          sendJson(res, 503, {
            error:
              'Stripe billing is not configured on this worker (set STRIPE_SECRET_KEY & STRIPE_PRICE_*).',
          });
          return;
        }
        const session = await createStripeCheckoutSession({
          secretKey: stripeSecret,
          priceId,
          orgId: checkout.orgId,
          orgEmail: checkout.orgEmail,
          planTier: checkout.planTier,
          successUrl: checkout.successUrl,
          cancelUrl: checkout.cancelUrl,
        });
        sendJson(res, 200, session);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/billing/portal') {
        if (!isPrivilegedScope) {
          sendJson(res, 403, { error: 'Billing portal requires admin or API key credentials.' });
          return;
        }
        const rawBody = await readRawBody(req, 32_768);
        const portalInput = validateBillingPortalInput(
          parseJsonObject(rawBody),
          env.NODE_ENV !== 'production'
        );
        const stripeSecret = env.STRIPE_SECRET_KEY?.trim();
        if (!stripeSecret) {
          sendJson(res, 503, { error: 'Stripe billing is not configured.' });
          return;
        }
        if (supabaseCfg) {
          if (!portalInput.orgId) {
            sendJson(res, 400, { error: 'Missing orgId to verify billing customer ownership.' });
            return;
          }
          const billingStatus = await supabaseBreaker.execute(() =>
            getOrgBillingStatus(supabaseCfg, portalInput.orgId)
          );
          if (
            !billingStatus.stripeCustomerId ||
            billingStatus.stripeCustomerId !== portalInput.customerId
          ) {
            sendJson(res, 403, {
              error: 'Stripe customerId does not belong to this organization.',
            });
            return;
          }
        }
        const portal = await createStripePortalSession({
          secretKey: stripeSecret,
          customerId: portalInput.customerId,
          returnUrl: portalInput.returnUrl,
        });
        sendJson(res, 200, portal);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/slack-notify') {
        const rawBody = await readRawBody(req, 128_000);
        const { webhookUrl, payload } = parseJsonObject(rawBody);
        const check = engine.validateExternalWebhookUrl(String(webhookUrl || ''), {
          allowLocalhost: allowPrivateTargets,
        });
        if (!check.valid) {
          sendJson(res, 400, { error: check.reason });
          return;
        }
        const upstream = await slackBreaker.execute(() =>
          safeOutboundFetch(
            check.url.toString(),
            {
              validateCrawlTargetUrl: engine.validateExternalWebhookUrl,
              isPrivateIpAddress: engine.isPrivateIpAddress,
            },
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload ?? {}),
              allowLocalhost: allowPrivateTargets,
            }
          )
        );
        if (!upstream.ok) {
          sendJson(res, 400, { error: upstream.reason });
          return;
        }
        sendJson(res, upstream.status >= 200 && upstream.status < 300 ? 200 : upstream.status, {
          ok: upstream.status >= 200 && upstream.status < 300,
          status: upstream.status,
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/github-issue') {
        const rawBody = await readRawBody(req, 256_000);
        const { repo, title, body, labels, token } = parseJsonObject(rawBody);
        const userToken = typeof token === 'string' ? token.trim() : '';
        const effectiveToken =
          userToken || (isPrivilegedScope ? (env.GITHUB_TOKEN || '').trim() : '');
        if (!engine.isValidGitHubRepoSlug(repo)) {
          sendJson(res, 400, { error: 'Invalid GitHub repo slug (expected owner/repo)' });
          return;
        }
        if (typeof title !== 'string' || !title.trim() || typeof body !== 'string') {
          sendJson(res, 400, { error: 'Invalid title or body for GitHub issue' });
          return;
        }
        if (!effectiveToken) {
          sendJson(res, isPrivilegedScope ? 400 : 403, {
            error: isPrivilegedScope
              ? 'Missing GitHub token (pass token or configure GITHUB_TOKEN on worker)'
              : 'Early-access callers must provide their own GitHub token.',
          });
          return;
        }
        const cleanLabels = Array.isArray(labels)
          ? labels.filter((/** @type {unknown} */ l) => typeof l === 'string').slice(0, 12)
          : ['qaforge', 'bug'];
        const ghRes = await githubBreaker.execute(() =>
          fetch(`https://api.github.com/repos/${repo}/issues`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${effectiveToken}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              title: title.slice(0, 256),
              body: body.slice(0, 65_000),
              labels: cleanLabels,
            }),
          })
        );
        const ghText = await ghRes.text();
        res.statusCode = ghRes.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(ghText);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/linear-issue') {
        const rawBody = await readRawBody(req, 256_000);
        const { teamId, projectName, defect, script, apiKey } = parseJsonObject(rawBody);
        const userKey = typeof apiKey === 'string' ? apiKey.trim() : '';
        const effectiveKey =
          userKey || (isPrivilegedScope ? (env.LINEAR_API_KEY || '').trim() : '');
        if (!effectiveKey || typeof teamId !== 'string' || !teamId.trim() || !defect) {
          sendJson(res, isPrivilegedScope ? 400 : 403, {
            error: isPrivilegedScope
              ? 'Missing teamId, defect, or Linear API key (LINEAR_API_KEY)'
              : 'Early-access callers must provide their own Linear API key.',
          });
          return;
        }
        const issue = await engine.createLinearIssue({
          apiKey: effectiveKey,
          teamId: teamId.trim(),
          projectName:
            typeof projectName === 'string' && projectName.trim()
              ? projectName.trim()
              : 'QAForge Target',
          defect,
          script,
        });
        sendJson(res, 200, issue);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/cron/nightly') {
        if (!isPrivilegedScope) {
          sendJson(res, 403, { error: 'Nightly cron triggers require admin credentials.' });
          return;
        }
        const rawBody = await readRawBody(req, 1_000_000);
        const parsedCron = parseJsonObject(rawBody);
        let projects = Array.isArray(parsedCron.projects) ? parsedCron.projects : [];
        if (projects.length === 0 && supabaseCfg) {
          projects = await listScheduledProjectsFromSupabase(supabaseCfg);
        }
        const summary = await executeScheduledProjectBatch(projects);
        sendJson(res, 200, summary);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/fix-proposals/synthesize') {
        if (!engine.isFeatureEnabled('FF_FIX_PATCHES', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_FIX_PATCHES is disabled.' });
          return;
        }
        const rawBody = await readRawBody(req);
        const body = parseJsonObject(rawBody);
        if (!body.defect || !body.sourceFiles || typeof body.sourceFiles !== 'object') {
          sendJson(res, 400, { error: 'Missing defect or sourceFiles map' });
          return;
        }
        const result = await engine.synthesizeFixPatch({
          defect: body.defect,
          projectId: body.projectId,
          targetSha: body.targetSha,
          resolvedFrames: body.resolvedFrames,
          domSourceMapFiles: body.domSourceMapFiles,
          sourceFiles: body.sourceFiles,
          verifyApplyCheck: (/** @type {any} */ files, /** @type {any} */ diff) =>
            verifyUnifiedDiffInScratchSandbox(files, diff),
          env,
        });
        if (!result.ok || !result.proposal) {
          sendJson(res, 422, {
            ok: false,
            error: result.rejectedReason || 'Patch synthesis failed guardrails',
          });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/fix-proposals/open-pr') {
        if (!isPrivilegedScope) {
          sendJson(res, 403, { error: 'Opening fix PRs requires admin or API key credentials.' });
          return;
        }
        if (!engine.isFeatureEnabled('FF_FIX_PATCHES', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_FIX_PATCHES is disabled.' });
          return;
        }
        const rawBody = await readRawBody(req);
        const body = parseJsonObject(rawBody);
        if (!body.repo || !body.proposal?.diff || !body.prHeadBranch || !body.expectedHeadSha) {
          sendJson(res, 400, {
            error: 'Missing repo, proposal.diff, prHeadBranch, or expectedHeadSha',
          });
          return;
        }
        const parsed = engine.parseUnifiedDiff(body.proposal.diff);
        if (!parsed.ok || !parsed.parsed) {
          sendJson(res, 422, { error: parsed.reason || 'Invalid patch diff' });
          return;
        }
        const applied = engine.applyUnifiedDiffToSourceMap(
          body.sourceFiles || {},
          body.proposal.diff
        );
        if (!applied.ok || !applied.updatedFiles) {
          sendJson(res, 422, { error: applied.reason || 'Patch could not apply to sourceFiles' });
          return;
        }
        const delivery = await githubBreaker.execute(() =>
          deliverFixProposalToGitHub({
            repo: body.repo,
            prNumber: body.prNumber,
            prHeadBranch: body.prHeadBranch,
            defaultBranch: body.defaultBranch,
            expectedHeadSha: body.expectedHeadSha,
            token: (body.token || env.GITHUB_TOKEN || '').trim(),
            proposal: body.proposal,
            parsedDiff: parsed.parsed,
            updatedFileContents: applied.updatedFiles,
            prFiles: body.prFiles,
            permissions: body.permissions,
            shareUrl: body.shareUrl,
            defectSummary: body.defectSummary,
            preferFixPrOverSuggestions: Boolean(body.preferFixPrOverSuggestions),
            env,
          })
        );
        sendJson(res, 200, delivery);
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/api/analytics/quality') {
        if (!engine.isFeatureEnabled?.('FF_ANALYTICS', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_ANALYTICS is disabled.' });
          return;
        }
        const projectId = reqUrl.searchParams.get('projectId')?.trim();
        if (!pgPool) {
          sendJson(res, 503, { error: 'Database pool unavailable.' });
          return;
        }
        if (!projectId || !isValidUuid(projectId)) {
          sendJson(res, 400, { error: 'Missing or invalid projectId UUID query parameter' });
          return;
        }
        const windowDays = normalizeAnalyticsWindowDays(
          reqUrl.searchParams.get('window') || undefined
        );
        const summary = await fetchQualityAnalyticsFromPostgres(pgPool, {
          projectId: projectId.trim(),
          windowDays,
          engine,
        });
        sendJson(res, 200, summary);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/analytics/rollup') {
        if (!isPrivilegedScope) {
          sendJson(res, 403, { error: 'Analytics rollup ingestion requires admin credentials.' });
          return;
        }
        if (!engine.isFeatureEnabled?.('FF_ANALYTICS', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_ANALYTICS is disabled.' });
          return;
        }
        if (!pgPool) {
          sendJson(res, 503, { error: 'Database pool unavailable.' });
          return;
        }
        const rawBody = await readRawBody(req, 1_000_000);
        const body = parseJsonObject(rawBody);
        if (!isValidUuid(body.projectId) || !body.run || typeof body.run !== 'object') {
          sendJson(res, 400, { error: 'Missing valid projectId UUID or run payload' });
          return;
        }
        await recordRunToAnalyticsTables(pgPool, {
          projectId: body.projectId.trim(),
          run: body.run,
          day: typeof body.day === 'string' ? body.day.slice(0, 32) : undefined,
          engine,
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/share') {
        if (!engine.isFeatureEnabled?.('FF_SHARE', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_SHARE is disabled.' });
          return;
        }
        const r2Config =
          typeof engine.buildR2ConfigFromEnv === 'function'
            ? engine.buildR2ConfigFromEnv(env)
            : null;
        if (!pgPool || !r2Config) {
          sendJson(res, 503, {
            error: 'Postgres and R2 storage must be configured for share links.',
          });
          return;
        }
        const rawBody = await readRawBody(req, 1_000_000);
        const shareInput = validateShareCreateInput(
          parseJsonObject(rawBody),
          env.NODE_ENV !== 'production'
        );
        const created = await createShareLinkRecord({
          pool: pgPool,
          r2Config,
          engine,
          projectId: shareInput.projectId,
          defect: shareInput.defect,
          script: shareInput.script,
          createdBy: shareInput.createdBy,
          expiryPreset: shareInput.expiryPreset,
          shareBaseUrl: shareInput.shareBaseUrl || origin,
          artifactKeys: shareInput.artifactKeys,
        });
        sendJson(res, 201, created);
        return;
      }

      if (
        req.method === 'POST' &&
        reqUrl.pathname.startsWith('/api/share/') &&
        reqUrl.pathname.endsWith('/revoke')
      ) {
        if (!engine.isFeatureEnabled?.('FF_SHARE', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_SHARE is disabled.' });
          return;
        }
        if (!pgPool) {
          sendJson(res, 503, { error: 'Database pool unavailable.' });
          return;
        }
        const rawId = safeDecodeUriComponent(
          reqUrl.pathname.slice('/api/share/'.length, -'/revoke'.length)
        );
        const body = parseJsonObject(await readRawBody(req, 16_384));
        if (
          !rawId ||
          !isValidUuid(rawId) ||
          typeof body.projectId !== 'string' ||
          !isValidUuid(body.projectId)
        ) {
          sendJson(res, 400, { error: 'Missing valid share link id or projectId UUID.' });
          return;
        }
        const revoked = await revokeShareLinkRecord(pgPool, {
          id: rawId.trim(),
          projectId: body.projectId.trim(),
        });
        sendJson(res, revoked.revoked ? 200 : 404, revoked);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/baselines/approve') {
        if (!engine.isFeatureEnabled?.('FF_ENGINE_V2', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_ENGINE_V2 is disabled.' });
          return;
        }
        if (!pgPool) {
          sendJson(res, 503, { error: 'Database pool unavailable.' });
          return;
        }
        const baseline = validateBaselineInput(parseJsonObject(await readRawBody(req, 65_536)));
        const connectClient = () =>
          typeof (/** @type {any} */ (pgPool).connect) === 'function'
            ? /** @type {any} */ (pgPool).connect()
            : Promise.resolve(pgPool);
        const approved = await engine.approveVisualBaselineAtomically(connectClient, {
          projectId: baseline.projectId,
          routeKey: baseline.routeKey,
          viewport: baseline.viewport,
          browser: baseline.browser,
          sha256: baseline.sha256,
          actorId: baseline.actorId,
          masks: baseline.masks,
        });
        sendJson(res, 200, { approved: true, ...approved });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/baselines/reject') {
        if (!engine.isFeatureEnabled?.('FF_ENGINE_V2', env)) {
          sendJson(res, 403, { error: 'Feature flag QAFORGE_FF_ENGINE_V2 is disabled.' });
          return;
        }
        if (!pgPool) {
          sendJson(res, 503, { error: 'Database pool unavailable.' });
          return;
        }
        const baseline = validateBaselineInput(parseJsonObject(await readRawBody(req, 65_536)));
        const rejected = await engine.rejectVisualBaselineSql(pgPool, {
          projectId: baseline.projectId,
          routeKey: baseline.routeKey,
          viewport: baseline.viewport,
          browser: baseline.browser,
          sha256: baseline.sha256,
        });
        sendJson(res, rejected ? 200 : 404, { rejected });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/api/defects/disposition') {
        if (!pgPool) {
          sendJson(res, 503, { error: 'Database pool unavailable.' });
          return;
        }
        const input = validateDefectDispositionInput(
          parseJsonObject(await readRawBody(req, 32_768))
        );
        const updated = await updateDefectDispositionSql(pgPool, input);
        if (!updated) {
          sendJson(res, 404, { error: 'Defect signature not found for this project.' });
          return;
        }
        sendJson(res, 200, { updated: true, record: updated });
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      if (err instanceof HttpInputError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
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
      sendJson(res, 500, {
        error:
          env.NODE_ENV === 'production'
            ? 'Internal server error'
            : err instanceof Error
              ? err.message
              : String(err),
      });
    }
  });

  const cronIntervalMs = Number(env.QAFORGE_CRON_INTERVAL_MS || 0);
  if (cronIntervalMs >= 60_000 && supabaseCfg) {
    const cronTimer = setInterval(async () => {
      try {
        const scheduled = await listScheduledProjectsFromSupabase(supabaseCfg);
        if (scheduled.length > 0) {
          await executeScheduledProjectBatch(scheduled);
        }
      } catch {
        // Keep background cron loop resilient
      }
    }, cronIntervalMs);
    cronTimer.unref();
    server.on('close', () => clearInterval(cronTimer));
  }

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  server.on('close', () => {
    void engine.sharedBrowserPool?.closeAll?.().catch(() => {});
  });

  return {
    server,
    setDraining(/** @type {boolean} */ next) {
      draining = next;
    },
  };
}
