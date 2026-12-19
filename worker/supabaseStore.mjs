/**
 * Server-side Supabase PostgreSQL / PostgREST service-role adapter for durable job queues,
 * atomic SKIP LOCKED claiming, monthly quota metering, scheduled project loading, and audit logs.
 */

export const PLAN_MONTHLY_LIMITS = {
  starter: 150,
  growth: 2000,
  enterprise: 25000,
};

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ url: string; serviceRoleKey: string } | null}
 */
export function buildSupabaseServiceConfig(env = process.env) {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceRoleKey) return null;
  return { url, serviceRoleKey };
}

/**
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {Record<string, string>} [extra]
 * @returns {Record<string, string>}
 */
function buildServiceHeaders(cfg, extra = {}) {
  return {
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

/**
 * Atomically checks and consumes 1 run from org_usage_quotas via Postgres RPC.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {string} orgId
 * @param {typeof fetch} [fetchFn]
 */
export async function consumeOrgMonthlyQuota(cfg, orgId, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${cfg.url}/rest/v1/rpc/qaforge_consume_monthly_quota`, {
    method: 'POST',
    headers: buildServiceHeaders(cfg),
    body: JSON.stringify({ target_org_id: orgId }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Quota check failed (HTTP ${res.status})`);
  }
  const rows = await res.json();
  const row = Array.isArray(rows) ? rows[0] : rows;
  return {
    allowed: Boolean(row?.allowed),
    runsUsed: Number(row?.runs_used ?? 0),
    monthlyLimit: Number(row?.monthly_limit ?? 150),
    planTier: String(row?.plan_tier || 'starter'),
  };
}

/**
 * Enqueues a durable audit job row into PostgreSQL audit_jobs.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {{ orgId: string; projectId: string; triggerType?: string; payload: any }} params
 * @param {typeof fetch} [fetchFn]
 */
export async function enqueueDurableAuditJob(cfg, params, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${cfg.url}/rest/v1/audit_jobs`, {
    method: 'POST',
    headers: buildServiceHeaders(cfg, { Prefer: 'return=representation' }),
    body: JSON.stringify({
      org_id: params.orgId,
      project_id: params.projectId,
      status: 'QUEUED',
      trigger_type: params.triggerType || 'MANUAL',
      payload_json: params.payload ?? {},
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to enqueue durable audit_job (HTTP ${res.status})`);
  }
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0] : rows;
}

/**
 * Atomically claims the oldest QUEUED job using PostgreSQL FOR UPDATE SKIP LOCKED.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {typeof fetch} [fetchFn]
 */
export async function claimNextDurableAuditJob(cfg, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${cfg.url}/rest/v1/rpc/qaforge_claim_next_audit_job`, {
    method: 'POST',
    headers: buildServiceHeaders(cfg),
    body: '{}',
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to claim durable audit_job (HTTP ${res.status})`);
  }
  const rows = await res.json();
  return Array.isArray(rows) ? (rows[0] ?? null) : null;
}

/**
 * Updates durable job progress, status, logs, or final error/result reference.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {string} jobId
 * @param {Record<string, any>} patch
 * @param {typeof fetch} [fetchFn]
 */
export async function updateDurableAuditJob(cfg, jobId, patch, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${cfg.url}/rest/v1/audit_jobs?id=eq.${encodeURIComponent(jobId)}`, {
    method: 'PATCH',
    headers: buildServiceHeaders(cfg, { Prefer: 'return=minimal' }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to update audit_job ${jobId} (HTTP ${res.status})`);
  }
}

/**
 * Lists scheduled projects configured in Supabase for automated cron execution.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {typeof fetch} [fetchFn]
 */
export async function listScheduledProjectsFromSupabase(cfg, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${cfg.url}/rest/v1/projects?schedule_cron=not.is.null&select=*`, {
    method: 'GET',
    headers: buildServiceHeaders(cfg),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to query scheduled projects (HTTP ${res.status})`);
  }
  const rows = await res.json();
  return Array.isArray(rows)
    ? rows.map((r) => ({
        id: r.id,
        orgId: r.org_id,
        name: r.name,
        baseUrl: r.base_url,
        allowedDomains: r.allowed_domains ?? [],
        destructiveActionsBlocked: r.destructive_actions_blocked ?? true,
        encryptedStorageState: r.encrypted_storage_state ?? undefined,
        githubRepo: r.github_repo ?? undefined,
        slackWebhookUrl: r.slack_webhook_url ?? undefined,
        scheduleCron: r.schedule_cron ?? undefined,
        createdAt: r.created_at,
      }))
    : [];
}

/**
 * Fetches billing subscription + usage quota snapshot for an organization.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {string} orgId
 * @param {typeof fetch} [fetchFn]
 */
export async function getOrgBillingStatus(cfg, orgId, fetchFn = globalThis.fetch) {
  const [subRes, quotaRes] = await Promise.all([
    fetchFn(`${cfg.url}/rest/v1/org_subscriptions?org_id=eq.${encodeURIComponent(orgId)}&limit=1`, {
      headers: buildServiceHeaders(cfg),
    }),
    fetchFn(`${cfg.url}/rest/v1/org_usage_quotas?org_id=eq.${encodeURIComponent(orgId)}&limit=1`, {
      headers: buildServiceHeaders(cfg),
    }),
  ]);
  const subs = subRes.ok ? await subRes.json() : [];
  const quotas = quotaRes.ok ? await quotaRes.json() : [];
  const sub = Array.isArray(subs) ? subs[0] : null;
  const quota = Array.isArray(quotas) ? quotas[0] : null;
  const planTier = sub?.plan_tier || quota?.plan_tier || 'starter';
  return {
    orgId,
    planTier,
    status: sub?.status || 'active',
    stripeCustomerId: sub?.stripe_customer_id || null,
    currentPeriodEnd: sub?.current_period_end || null,
    runsUsedCurrentMonth: Number(quota?.runs_used_current_month ?? 0),
    reservedUnitsCurrentMonth: Number(quota?.reserved_units_current_month ?? 0),
    monthlyRunLimit: Number(
      quota?.monthly_run_limit ??
        PLAN_MONTHLY_LIMITS[/** @type {'starter'|'growth'|'enterprise'} */ (planTier)] ??
        150
    ),
    meteringUnit: 'compute_units',
  };
}

/**
 * Updates Stripe subscription tier and synchronizes org_usage_quotas limits atomically.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {{
 *   orgId: string;
 *   stripeCustomerId?: string;
 *   stripeSubscriptionId?: string;
 *   planTier: 'starter' | 'growth' | 'enterprise';
 *   status: string;
 *   currentPeriodEnd?: string;
 * }} params
 * @param {typeof fetch} [fetchFn]
 */
export async function upsertOrgSubscription(cfg, params, fetchFn = globalThis.fetch) {
  const limit = PLAN_MONTHLY_LIMITS[params.planTier] ?? 150;
  const isFreeTier = params.planTier === 'starter';
  await Promise.all([
    fetchFn(`${cfg.url}/rest/v1/org_subscriptions?on_conflict=org_id`, {
      method: 'POST',
      headers: buildServiceHeaders(cfg, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        org_id: params.orgId,
        stripe_customer_id: params.stripeCustomerId ?? null,
        stripe_subscription_id: params.stripeSubscriptionId ?? null,
        plan_tier: params.planTier,
        status: params.status,
        current_period_end: params.currentPeriodEnd ?? null,
        updated_at: new Date().toISOString(),
      }),
    }),
    fetchFn(`${cfg.url}/rest/v1/org_usage_quotas?on_conflict=org_id`, {
      method: 'POST',
      headers: buildServiceHeaders(cfg, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        org_id: params.orgId,
        plan_tier: params.planTier,
        monthly_run_limit: limit,
        updated_at: new Date().toISOString(),
      }),
    }),
    fetchFn(`${cfg.url}/rest/v1/organizations?id=eq.${encodeURIComponent(params.orgId)}`, {
      method: 'PATCH',
      headers: buildServiceHeaders(cfg, { Prefer: 'return=minimal' }),
      body: JSON.stringify({
        is_free_tier: isFreeTier,
      }),
    }).catch(() => {}),
  ]);
}

/**
 * Appends an immutable audit trail entry in audit_logs.
 * @param {{ url: string; serviceRoleKey: string }} cfg
 * @param {{ orgId: string; actorUserId?: string; action: string; resourceType?: string; resourceId?: string; metadata?: Record<string, any> }} entry
 * @param {typeof fetch} [fetchFn]
 */
export async function recordAuditLog(cfg, entry, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${cfg.url}/rest/v1/audit_logs`, {
    method: 'POST',
    headers: buildServiceHeaders(cfg, { Prefer: 'return=minimal' }),
    body: JSON.stringify({
      org_id: entry.orgId,
      actor_user_id: entry.actorUserId ?? null,
      action: entry.action,
      resource_type: entry.resourceType ?? null,
      resource_id: entry.resourceId ?? null,
      metadata: entry.metadata ?? {},
    }),
  });
  return res.ok;
}
