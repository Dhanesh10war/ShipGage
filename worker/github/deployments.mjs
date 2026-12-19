/**
 * Handles GitHub `deployment_status` webhooks (Vercel, Netlify, Render previews & production),
 * enforces 72h `X-GitHub-Delivery` idempotency, validates `environment_url` against `urlSecurity.ts`,
 * computes `repo:sha:environment` idempotency keys, tags env (`preview` vs `production`),
 * publishes Check Runs on that SHA, and wires preview Fix-branch re-verification (Wave 3 hook).
 */

/**
 * Resolves canonical environment tag (`production` or `preview`) from GitHub `deployment` payload.
 *
 * @param {any} deployment
 * @returns {'production' | 'preview'}
 */
export function resolveDeploymentEnvironment(deployment) {
  if (deployment?.production_environment === true) {
    return 'production';
  }
  const envLabel = String(deployment?.environment || '')
    .trim()
    .toLowerCase();
  if (envLabel === 'production' || envLabel === 'prod') {
    return 'production';
  }
  return 'preview';
}

/**
 * Extracts validated deployment metadata for `deployment_status` when `state === 'success'` and `environment_url` is set.
 *
 * @param {any} payload
 */
export function extractDeploymentStatusSpec(payload) {
  const status = payload?.deployment_status;
  if (!status || status.state !== 'success') {
    return null;
  }
  const envUrl = String(status.environment_url || status.target_url || '').trim();
  if (!envUrl) {
    return null;
  }

  const deployment = payload?.deployment || {};
  const repoFullName = String(payload?.repository?.full_name || 'unknown/repo').trim();
  const sha = String(deployment.sha || payload?.sha || 'HEAD').trim();
  const environment = resolveDeploymentEnvironment(deployment);
  const rawEnvironmentName = String(deployment.environment || environment).trim();
  const ref = String(deployment.ref || '').trim();
  const idempotencyKey = `${repoFullName}:${sha}:${rawEnvironmentName}`;

  let parsedHost = '';
  try {
    parsedHost = new URL(envUrl).hostname;
  } catch {
    // Malformed URL handled cleanly by validateDeploymentEnvironmentUrl
  }

  return {
    triggerType: /** @type {const} */ ('CI_PULL_REQUEST'),
    repoFullName,
    headSha: sha,
    ref,
    environment,
    rawEnvironmentName,
    environmentUrl: envUrl,
    idempotencyKey,
    project: {
      id: `gh-deploy-${deployment.id ?? sha.slice(0, 8)}`,
      orgId: payload?.org_id || undefined,
      name: `${repoFullName} (${rawEnvironmentName})`,
      baseUrl: envUrl,
      allowedDomains: parsedHost ? [parsedHost] : [],
      destructiveActionsBlocked: true,
      githubRepo: repoFullName,
      createdAt: new Date().toISOString(),
    },
  };
}

/**
 * Records an incoming `X-GitHub-Delivery` UUID in Postgres for 72h deduplication.
 * Also purges expired receipts lazily.
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> } | null} pool
 * @param {{ deliveryId?: string; eventName: string; repoFullName?: string; action?: string; idempotencyKey?: string }} opts
 * @returns {Promise<{ isDuplicate: boolean }>}
 */
export async function recordWebhookDeliveryIfNew(pool, opts) {
  const deliveryId = String(opts.deliveryId || '').trim();
  if (!pool || !deliveryId) {
    return { isDuplicate: false };
  }

  // Purge expired >72h entries cleanly
  await pool
    .query(`DELETE FROM github_webhook_deliveries WHERE expires_at <= NOW()`)
    .catch(() => {});

  const res = await pool.query(
    `INSERT INTO github_webhook_deliveries
       (delivery_id, event_name, repo_full_name, action, idempotency_key, received_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), NOW() + INTERVAL '72 hours')
     ON CONFLICT (delivery_id) DO NOTHING
     RETURNING delivery_id`,
    [
      deliveryId,
      opts.eventName,
      opts.repoFullName || null,
      opts.action || null,
      opts.idempotencyKey || null,
    ]
  );

  return { isDuplicate: res.rows.length === 0 };
}

/**
 * Validates `deployment_status.environment_url` using `urlSecurity.ts` + DNS-pinned safety,
 * returning an explicit structured security rejection event if blocked.
 *
 * @param {string} rawUrl
 * @param {(url: string) => Promise<{ valid: boolean; reason?: string }>} assertSafeTargetUrl
 */
export async function validateDeploymentEnvironmentUrl(rawUrl, assertSafeTargetUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      valid: false,
      event: {
        type: 'deployment_url_rejected',
        reason: 'Malformed deployment environment_url',
        url: rawUrl,
      },
    };
  }
  const safety = await assertSafeTargetUrl(parsed.toString());
  if (!safety.valid) {
    return {
      valid: false,
      event: {
        type: 'deployment_url_ssrf_blocked',
        reason: safety.reason || 'Deployment environment_url failed SSRF guard',
        url: parsed.toString(),
      },
    };
  }
  return { valid: true, url: parsed.toString() };
}

/**
 * Processes a `deployment_status` webhook end-to-end:
 * 1. Checks `X-GitHub-Delivery` 72h deduplication
 * 2. Validates `environment_url` via `urlSecurity` (recording structured rejection event on block)
 * 3. Re-verifies matching `qaforge/fix-<defectId>` preview branches if active
 * 4. Enqueues audit with `repo:sha:environment` idempotency key & tags `environment` (`production` | `preview`)
 *
 * @param {{
 *   pool?: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> } | null;
 *   broker?: any;
 *   engine: any;
 *   deliveryId?: string;
 *   payload: any;
 *   defaultOrgId?: string;
 *   defaultProjectId?: string;
 *   assertSafeTargetUrl: (url: string) => Promise<{ valid: boolean; reason?: string }>;
 *   onBeforeEnqueue?: (ctx: { orgId: string; projectId: string; spec: any }) => Promise<{ allowed: boolean; statusCode?: number; error?: string; reservationId?: string; release?: (reason: string) => Promise<void> }>;
 *   onSecurityRejection?: (evt: { type: string; reason: string; url: string; repoFullName: string }) => Promise<void> | void;
 *   onAuditCompleted?: (run: any, spec: any) => Promise<void> | void;
 * }} opts
 */
export async function handleDeploymentStatusWebhook(opts) {
  const spec = extractDeploymentStatusSpec(opts.payload);
  if (!spec) {
    return {
      statusCode: 202,
      body: {
        accepted: false,
        reason: 'Ignored non-success or missing environment_url deployment_status',
      },
    };
  }

  const dedupe = await recordWebhookDeliveryIfNew(opts.pool || opts.broker?.pool || null, {
    deliveryId: opts.deliveryId,
    eventName: 'deployment_status',
    repoFullName: spec.repoFullName,
    action: opts.payload?.deployment_status?.state || 'success',
    idempotencyKey: spec.idempotencyKey,
  });

  if (dedupe.isDuplicate) {
    return {
      statusCode: 200,
      body: {
        ok: true,
        duplicate: true,
        noop: true,
        deliveryId: opts.deliveryId,
        idempotencyKey: spec.idempotencyKey,
      },
    };
  }

  const urlCheck = await validateDeploymentEnvironmentUrl(
    spec.environmentUrl,
    opts.assertSafeTargetUrl
  );
  if (!urlCheck.valid && urlCheck.event) {
    await opts.onSecurityRejection?.({
      ...urlCheck.event,
      repoFullName: spec.repoFullName,
    });
    return {
      statusCode: 400,
      body: {
        accepted: false,
        error: urlCheck.event.reason,
        securityEvent: urlCheck.event,
      },
    };
  }

  // Wave 3 Preview Re-Verification hook when deployment is for `qaforge/fix-<defectId>` branch
  const pgPool = opts.pool || opts.broker?.pool || null;
  let fixProposalRow = null;
  if (pgPool && spec.ref.startsWith('qaforge/fix-')) {
    const propRes = await pgPool
      .query(
        `SELECT id, defect_id, project_id, branch_name
         FROM fix_proposals
         WHERE branch_name = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [spec.ref]
      )
      .catch(() => ({ rows: [] }));
    fixProposalRow = propRes.rows[0] || null;
  }

  let orgId = opts.payload?.org_id || opts.defaultOrgId;
  let projectId = opts.payload?.project_id || fixProposalRow?.project_id || opts.defaultProjectId;
  if ((!orgId || !projectId) && pgPool && spec.repoFullName) {
    const repoMatch = await pgPool
      .query(
        `SELECT id, org_id FROM projects WHERE github_repo = $1 ORDER BY updated_at DESC LIMIT 1`,
        [spec.repoFullName]
      )
      .catch(() => ({ rows: [] }));
    if (repoMatch.rows[0]) {
      orgId = orgId || String(repoMatch.rows[0].org_id);
      projectId = projectId || String(repoMatch.rows[0].id);
    }
  }

  if (opts.broker && orgId && projectId) {
    const existingId =
      typeof opts.broker.getJobByIdempotencyKey === 'function'
        ? await opts.broker.getJobByIdempotencyKey(spec.idempotencyKey).catch(() => null)
        : null;
    if (existingId) {
      return {
        statusCode: 202,
        body: {
          accepted: true,
          queued: true,
          jobId: existingId,
          deduped: true,
          idempotencyKey: spec.idempotencyKey,
          environment: spec.environment,
          headSha: spec.headSha,
          fixProposalId: fixProposalRow?.id || null,
        },
      };
    }

    const quotaGate = opts.onBeforeEnqueue
      ? await opts.onBeforeEnqueue({ orgId: String(orgId), projectId: String(projectId), spec })
      : { allowed: true };
    if (!quotaGate.allowed) {
      return {
        statusCode: quotaGate.statusCode ?? 429,
        body: {
          accepted: false,
          queued: false,
          error: quotaGate.error || 'Monthly quota exceeded for automated deployment runs.',
        },
      };
    }

    let enqueued;
    try {
      enqueued = await opts.broker.enqueue({
        ...(quotaGate.reservationId ? { jobId: quotaGate.reservationId } : {}),
        orgId,
        projectId,
        project: { ...spec.project, id: projectId, orgId },
        options: {
          triggerType: 'CI_PULL_REQUEST',
          environment: spec.environment,
          headSha: spec.headSha,
          repoFullName: spec.repoFullName,
          fixProposalId: fixProposalRow?.id || undefined,
        },
        triggerType: 'CI_PULL_REQUEST',
        idempotencyKey: spec.idempotencyKey,
      });
    } catch (err) {
      await quotaGate.release?.('deployment_enqueue_error').catch(() => {});
      throw err;
    }

    if (enqueued.deduped || enqueued.backpressured) {
      await quotaGate
        .release?.(enqueued.deduped ? 'deployment_enqueue_deduped' : 'deployment_backpressured')
        .catch(() => {});
    }

    if (enqueued.backpressured) {
      return {
        statusCode: 429,
        body: {
          accepted: false,
          queued: false,
          backpressured: true,
          retryAfterSec: enqueued.retryAfterSec ?? 15,
          error: 'Organization queue saturation limit reached; retry shortly.',
        },
      };
    }

    return {
      statusCode: 202,
      body: {
        accepted: true,
        queued: true,
        jobId: enqueued.jobId,
        deduped: enqueued.deduped,
        idempotencyKey: spec.idempotencyKey,
        environment: spec.environment,
        headSha: spec.headSha,
        fixProposalId: fixProposalRow?.id || null,
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      accepted: true,
      queued: false,
      idempotencyKey: spec.idempotencyKey,
      environment: spec.environment,
      headSha: spec.headSha,
      spec,
      fixProposalId: fixProposalRow?.id || null,
    },
  };
}
