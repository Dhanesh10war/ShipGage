/**
 * Idempotent Compute-Unit (CU) metering & margin guardrails (`usage_ledger` + `org_usage_quotas`).
 * Guarantees:
 * - Zero double-charging on retries / `idempotency_key` deduplication (`UNIQUE (org_id, job_id, phase)`)
 * - Zero charges when a job is rejected by queue backpressure (`429`) or cancelled before work
 * - Fail-closed quota verification when the backing store is unreachable
 */

/** @typedef {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>; connect?: () => Promise<any>; release?: () => void }} MeteringPool */

/**
 * Estimates Compute Units (CUs) required for an audit configuration before dispatch.
 *
 * @param {Record<string, any> | undefined} options
 * @returns {{ estimatedUnits: number; breakdown: { base: number; extraPages: number; extraViewports: number; video: number } }}
 */
export function estimateAuditComputeUnits(options = {}) {
  const maxPages = Math.max(1, Number(options.maxPages ?? 5));
  const viewportsCount =
    Array.isArray(options.viewports) && options.viewports.length > 0 ? options.viewports.length : 1;
  const recordVideo = options.recordVideo !== false;

  const base = 1;
  const extraPages = Math.ceil(Math.max(0, maxPages - 5) / 5);
  const extraViewports = Math.max(0, viewportsCount - 1);
  const video = recordVideo ? 1 : 0;

  return {
    estimatedUnits: base + extraPages + extraViewports + video,
    breakdown: { base, extraPages, extraViewports, video },
  };
}

/**
 * Calculates actual settled Compute Units from observed execution telemetry.
 *
 * @param {any} run
 * @returns {number}
 */
export function calculateActualComputeUnits(run) {
  if (!run || typeof run !== 'object') return 1;
  const pages = Math.max(1, Number(run.pagesCrawledCount ?? 1));
  const extraPages = Math.ceil(Math.max(0, pages - 5) / 5);
  const hasVideo = Boolean(run.replayVideoUrl || run.artifactFiles?.replayVideoPath);
  const visionCalls = Array.isArray(run.defects)
    ? run.defects.filter((/** @type {any} */ d) => Boolean(d?.geminiVisionReport)).length
    : 0;
  return 1 + extraPages + (hasVideo ? 1 : 0) + visionCalls;
}

/**
 * Enforces tier-appropriate execution caps to protect gross margins on `$0` Starter workspaces
 * without altering paid tier limits.
 *
 * @param {string} planTier
 * @param {Record<string, any>} cleanOptions
 * @param {Record<string, string | undefined>} [env]
 * @returns {Record<string, any>}
 */
export function applyPlanExecutionGuardrails(planTier, cleanOptions, env = process.env) {
  if (planTier !== 'starter') {
    return cleanOptions;
  }
  const enforceStrictStarter =
    env.NODE_ENV === 'production' || env.QAFORGE_ENFORCE_STARTER_CAPS === 'true';
  if (!enforceStrictStarter) {
    return cleanOptions;
  }

  return {
    ...cleanOptions,
    maxPages: Math.min(5, Math.max(1, Number(cleanOptions.maxPages ?? 5))),
    recordVideo: false,
  };
}

/**
 * @template T
 * @param {MeteringPool} pool
 * @param {(client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> }) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withMeteringTx(pool, fn) {
  const client = typeof pool.connect === 'function' ? await pool.connect() : pool;
  const canTx = typeof client.query === 'function';
  if (!canTx) {
    throw new Error('Metering pool client does not implement query()');
  }
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (client !== pool && typeof client.release === 'function') {
      client.release();
    }
  }
}

/**
 * Atomically reserves Compute Units in `org_usage_quotas` & `usage_ledger` inside a transaction.
 * Idempotent by `(orgId, jobId)`: repeated calls for the same `jobId` never double-reserve.
 *
 * @param {MeteringPool} pool
 * @param {{
 *   orgId: string;
 *   jobId: string;
 *   estimatedUnits?: number;
 *   reason?: string;
 *   metadata?: Record<string, any>;
 * }} params
 * @returns {Promise<{
 *   allowed: boolean;
 *   deduped?: boolean;
 *   reservedUnits: number;
 *   runsUsed: number;
 *   reservedTotal: number;
 *   monthlyLimit: number;
 *   planTier: string;
 * }>}
 */
export async function reserveOrgComputeUnits(pool, params) {
  const units = Math.max(1, Math.floor(Number(params.estimatedUnits ?? 1)));
  const reason = params.reason || 'audit_enqueue';

  return withMeteringTx(pool, async (client) => {
    await client.query(
      `INSERT INTO org_usage_quotas (org_id)
       VALUES ($1::uuid)
       ON CONFLICT (org_id) DO NOTHING`,
      [params.orgId]
    );

    // Calendar month rollover resets both settled & reserved counters cleanly
    await client.query(
      `UPDATE org_usage_quotas
       SET runs_used_current_month = 0,
           reserved_units_current_month = 0,
           period_start = date_trunc('month', CURRENT_DATE)::date,
           updated_at = NOW()
       WHERE org_id = $1::uuid
         AND period_start < date_trunc('month', CURRENT_DATE)::date`,
      [params.orgId]
    );

    const quotaRes = await client.query(
      `SELECT runs_used_current_month, reserved_units_current_month, monthly_run_limit, plan_tier
       FROM org_usage_quotas
       WHERE org_id = $1::uuid
       FOR UPDATE`,
      [params.orgId]
    );
    const row = quotaRes.rows[0];
    const used = Number(row?.runs_used_current_month ?? 0);
    const reserved = Number(row?.reserved_units_current_month ?? 0);
    const limit = Number(row?.monthly_run_limit ?? 150);
    const planTier = String(row?.plan_tier || 'starter');

    const existingReserve = await client.query(
      `SELECT units
       FROM usage_ledger
       WHERE org_id = $1::uuid AND job_id = $2 AND phase = 'reserved'
       LIMIT 1`,
      [params.orgId, params.jobId]
    );
    if (existingReserve.rows.length > 0) {
      return {
        allowed: true,
        deduped: true,
        reservedUnits: Number(existingReserve.rows[0].units ?? units),
        runsUsed: used,
        reservedTotal: reserved,
        monthlyLimit: limit,
        planTier,
      };
    }

    if (limit > 0 && used + reserved + units > limit) {
      return {
        allowed: false,
        reservedUnits: 0,
        runsUsed: used,
        reservedTotal: reserved,
        monthlyLimit: limit,
        planTier,
      };
    }

    await client.query(
      `INSERT INTO usage_ledger (org_id, job_id, phase, units, reason, metadata)
       VALUES ($1::uuid, $2, 'reserved', $3, $4, $5::jsonb)
       ON CONFLICT (org_id, job_id, phase) DO NOTHING`,
      [params.orgId, params.jobId, units, reason, JSON.stringify(params.metadata || {})]
    );

    const updated = await client.query(
      `UPDATE org_usage_quotas
       SET reserved_units_current_month = reserved_units_current_month + $2,
           updated_at = NOW()
       WHERE org_id = $1::uuid
       RETURNING runs_used_current_month, reserved_units_current_month`,
      [params.orgId, units]
    );

    return {
      allowed: true,
      deduped: false,
      reservedUnits: units,
      runsUsed: Number(updated.rows[0]?.runs_used_current_month ?? used),
      reservedTotal: Number(updated.rows[0]?.reserved_units_current_month ?? reserved + units),
      monthlyLimit: limit,
      planTier,
    };
  });
}

/**
 * Settles actual Compute Units on job completion and releases the reservation delta.
 * Idempotent by `(orgId, jobId, 'settled')`.
 *
 * @param {MeteringPool} pool
 * @param {{
 *   orgId: string;
 *   jobId: string;
 *   actualUnits?: number;
 *   reason?: string;
 *   metadata?: Record<string, any>;
 * }} params
 */
export async function settleOrgComputeUnits(pool, params) {
  const actualUnits = Math.max(1, Math.floor(Number(params.actualUnits ?? 1)));

  return withMeteringTx(pool, async (client) => {
    const quotaCheck = await client.query(
      `SELECT org_id FROM org_usage_quotas WHERE org_id = $1::uuid FOR UPDATE`,
      [params.orgId]
    );
    if (quotaCheck.rows.length === 0) {
      await client.query(
        `INSERT INTO org_usage_quotas (org_id) VALUES ($1::uuid) ON CONFLICT (org_id) DO NOTHING`,
        [params.orgId]
      );
    }

    const closedCheck = await client.query(
      `SELECT phase, units
       FROM usage_ledger
       WHERE org_id = $1::uuid AND job_id = $2`,
      [params.orgId, params.jobId]
    );
    const phases = new Map(closedCheck.rows.map((r) => [String(r.phase), Number(r.units ?? 0)]));
    if (phases.has('settled') || phases.has('released')) {
      return { settled: false, alreadyClosed: true };
    }

    const reservedUnits = phases.get('reserved') ?? 0;

    await client.query(
      `INSERT INTO usage_ledger (org_id, job_id, phase, units, reason, metadata)
       VALUES ($1::uuid, $2, 'settled', $3, $4, $5::jsonb)`,
      [
        params.orgId,
        params.jobId,
        actualUnits,
        params.reason || 'audit_completed',
        JSON.stringify(params.metadata || {}),
      ]
    );

    const updated = await client.query(
      `UPDATE org_usage_quotas
       SET reserved_units_current_month = GREATEST(0, reserved_units_current_month - $2),
           runs_used_current_month = runs_used_current_month + $3,
           updated_at = NOW()
       WHERE org_id = $1::uuid
       RETURNING runs_used_current_month, reserved_units_current_month, monthly_run_limit`,
      [params.orgId, reservedUnits, actualUnits]
    );

    return {
      settled: true,
      alreadyClosed: false,
      actualUnits,
      releasedReservedUnits: reservedUnits,
      runsUsed: Number(updated.rows[0]?.runs_used_current_month ?? actualUnits),
      reservedTotal: Number(updated.rows[0]?.reserved_units_current_month ?? 0),
    };
  });
}

/**
 * Releases reserved Compute Units when a queued/in-flight job is cancelled, deduped, or rejected by backpressure.
 * Idempotent by `(orgId, jobId, 'released')`.
 *
 * @param {MeteringPool} pool
 * @param {{ orgId: string; jobId: string; reason?: string; metadata?: Record<string, any> }} params
 */
export async function releaseOrgComputeUnits(pool, params) {
  return withMeteringTx(pool, async (client) => {
    const lockRes = await client.query(
      `SELECT org_id FROM org_usage_quotas WHERE org_id = $1::uuid FOR UPDATE`,
      [params.orgId]
    );
    if (lockRes.rows.length === 0) {
      return { released: false, releasedUnits: 0 };
    }

    const ledgerRes = await client.query(
      `SELECT phase, units
       FROM usage_ledger
       WHERE org_id = $1::uuid AND job_id = $2`,
      [params.orgId, params.jobId]
    );
    const phases = new Map(ledgerRes.rows.map((r) => [String(r.phase), Number(r.units ?? 0)]));
    if (phases.has('released') || phases.has('settled') || !phases.has('reserved')) {
      return { released: false, releasedUnits: 0 };
    }

    const reservedUnits = phases.get('reserved') ?? 0;
    await client.query(
      `INSERT INTO usage_ledger (org_id, job_id, phase, units, reason, metadata)
       VALUES ($1::uuid, $2, 'released', $3, $4, $5::jsonb)`,
      [
        params.orgId,
        params.jobId,
        reservedUnits,
        params.reason || 'reservation_released',
        JSON.stringify(params.metadata || {}),
      ]
    );

    await client.query(
      `UPDATE org_usage_quotas
       SET reserved_units_current_month = GREATEST(0, reserved_units_current_month - $2),
           updated_at = NOW()
       WHERE org_id = $1::uuid`,
      [params.orgId, reservedUnits]
    );

    return { released: true, releasedUnits: reservedUnits };
  });
}

/**
 * Fetches Compute-Unit metering & subscription status directly from PostgreSQL for `/billing/status`.
 *
 * @param {MeteringPool} pool
 * @param {string} orgId
 */
export async function getOrgBillingStatusSql(pool, orgId) {
  const [subRes, quotaRes] = await Promise.all([
    pool.query(
      `SELECT plan_tier, status, stripe_customer_id, current_period_end
       FROM org_subscriptions
       WHERE org_id = $1::uuid
       LIMIT 1`,
      [orgId]
    ),
    pool.query(
      `SELECT plan_tier, runs_used_current_month, reserved_units_current_month, monthly_run_limit
       FROM org_usage_quotas
       WHERE org_id = $1::uuid
       LIMIT 1`,
      [orgId]
    ),
  ]);
  const sub = subRes.rows[0] || null;
  const quota = quotaRes.rows[0] || null;
  const planTier = String(sub?.plan_tier || quota?.plan_tier || 'starter');
  const fallbackLimit = planTier === 'enterprise' ? 25000 : planTier === 'growth' ? 2000 : 150;
  return {
    orgId,
    planTier,
    status: String(sub?.status || 'active'),
    stripeCustomerId: sub?.stripe_customer_id || null,
    currentPeriodEnd: sub?.current_period_end || null,
    runsUsedCurrentMonth: Number(quota?.runs_used_current_month ?? 0),
    reservedUnitsCurrentMonth: Number(quota?.reserved_units_current_month ?? 0),
    monthlyRunLimit: Number(quota?.monthly_run_limit ?? fallbackLimit),
    meteringUnit: 'compute_units',
  };
}
