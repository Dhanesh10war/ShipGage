/**
 * Control-plane Lease Reaper.
 * Runs in the control plane with PostgreSQL advisory lock leader election (`pg_try_advisory_lock`)
 * inside `broker.reapExpiredLeases()` so N control replicas never double-reap the same job.
 */

/**
 * Marks `fix_proposals` still in `reverify_status = 'pending'` older than `maxAgeMinutes`
 * (default 15 minutes per Wave 3) as `'skipped'` when no preview `deployment_status` arrived.
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> } | null | undefined} pool
 * @param {{ maxAgeMinutes?: number }} [options]
 * @returns {Promise<number>}
 */
export async function reapPendingFixProposalReverifies(pool, options = {}) {
  if (!pool) return 0;
  const maxAgeMinutes = Math.max(1, Number(options.maxAgeMinutes ?? 15));
  const res = await pool.query(
    `UPDATE fix_proposals
     SET reverify_status = 'skipped'
     WHERE reverify_status = 'pending'
       AND created_at <= NOW() - make_interval(mins => $1)
     RETURNING id`,
    [maxAgeMinutes]
  );
  return res.rowCount ?? res.rows.length;
}

/**
 * Starts the periodic lease reaper loop (plus pending Fix PR re-verify 15m expiry sweep).
 *
 * @param {{
 *   broker: import('../broker/index.mjs').Broker;
 *   intervalMs?: number;
 *   fixProposalTimeoutMinutes?: number;
 *   onError?: (err: unknown) => void;
 * }} options
 * @returns {{ stop: () => void; runOnce: () => Promise<{ reclaimed: number; deadLettered: number; skippedFixProposals: number }> }}
 */
export function startLeaseReaper(options) {
  const intervalMs = Math.max(250, options.intervalMs ?? 5_000);
  const fixProposalTimeoutMinutes = options.fixProposalTimeoutMinutes ?? 15;
  let stopped = false;
  let running = false;

  const runOnce = async () => {
    if (stopped || running) return { reclaimed: 0, deadLettered: 0, skippedFixProposals: 0 };
    running = true;
    try {
      const leaseRes = await options.broker.reapExpiredLeases();
      let skippedFixProposals = 0;
      if (options.broker.pool) {
        skippedFixProposals = await reapPendingFixProposalReverifies(options.broker.pool, {
          maxAgeMinutes: fixProposalTimeoutMinutes,
        }).catch(() => 0);
      }
      return { ...leaseRes, skippedFixProposals };
    } catch (err) {
      options.onError?.(err);
      return { reclaimed: 0, deadLettered: 0, skippedFixProposals: 0 };
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  timer.unref?.();

  return {
    runOnce,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
