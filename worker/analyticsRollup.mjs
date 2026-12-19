/**
 * Worker/control analytics rollup & PostgreSQL SQL read path for Wave 4 (`QAFORGE_FF_ANALYTICS`).
 * Computes all Quality metrics strictly from persisted database rows (never synthesized in UI).
 */

/**
 * Resolves numeric window length from `'7d' | '30d' | '90d'`.
 *
 * @param {string | number | undefined} raw
 * @returns {7 | 30 | 90}
 */
export function normalizeAnalyticsWindowDays(raw) {
  const s = String(raw || '30d').toLowerCase();
  if (s === '7' || s === '7d') return 7;
  if (s === '90' || s === '90d') return 90;
  return 30;
}

/**
 * Records a completed TestRun's verified defect signatures, 2-run resolution streaks,
 * route stats, and log-bucketed endpoint latencies into Postgres tables.
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} pool
 * @param {{
 *   projectId: string;
 *   run: any;
 *   day?: string;
 *   engine: any;
 * }} opts
 */
export async function recordRunToAnalyticsTables(pool, { projectId, run, day, engine }) {
  const targetDay = (day || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const envTag =
    run?.environment === 'production' || run?.environment === 'pr' ? run.environment : 'preview';

  const verifiedDefects = (run?.defects || []).filter(
    (/** @type {any} */ d) => d.verificationStatus === 'VERIFIED_DEFECT'
  );
  const intermittentDefects = (run?.defects || []).filter(
    (/** @type {any} */ d) => d.verificationStatus === 'INTERMITTENT_WARNING'
  );

  // 1. Track routes audited & failures / replay flips in route_stats
  const routeKeys = new Set();
  for (const node of run?.crawlNodes || []) {
    if (node?.pathname || node?.url) {
      routeKeys.add(engine.normalizeEndpointTemplate(node.pathname || node.url));
    }
  }
  for (const def of run?.defects || []) {
    if (def?.routeKey || def?.pageUrl) {
      routeKeys.add(def.routeKey || engine.normalizeEndpointTemplate(def.pageUrl));
    }
  }
  if (routeKeys.size === 0 && run?.targetUrl) {
    routeKeys.add(engine.normalizeEndpointTemplate(run.targetUrl));
  }

  for (const routeKey of routeKeys) {
    const routeVerified = verifiedDefects.filter(
      (/** @type {any} */ d) =>
        (d.routeKey || engine.normalizeEndpointTemplate(d.pageUrl || '/')) === routeKey
    ).length;
    const routeFlips = intermittentDefects.filter(
      (/** @type {any} */ d) =>
        (d.routeKey || engine.normalizeEndpointTemplate(d.pageUrl || '/')) === routeKey
    ).length;

    await pool.query(
      `INSERT INTO route_stats (project_id, route_key, day, runs, failures, replay_flips)
       VALUES ($1::uuid, $2, $3::date, 1, $4, $5)
       ON CONFLICT (project_id, route_key, day)
       DO UPDATE SET
         runs = route_stats.runs + 1,
         failures = route_stats.failures + EXCLUDED.failures,
         replay_flips = route_stats.replay_flips + EXCLUDED.replay_flips`,
      [projectId, routeKey, targetDay, routeVerified > 0 ? 1 : 0, routeFlips]
    );
  }

  // 2. Upsert seen verified defect signatures & reset clean streak
  const seenSignatures = new Set();
  for (const def of verifiedDefects) {
    const routeKey = def.routeKey || engine.normalizeEndpointTemplate(def.pageUrl || '/');
    const sig =
      def.signatureHash ||
      engine.computeDefectSignature({
        projectId,
        vector: def.type,
        routeKey,
        message: def.errorMessage || '',
      }).signature;
    seenSignatures.add(sig);

    await pool.query(
      `INSERT INTO defect_signatures
         (signature, project_id, vector, route_key, normalized_message, first_seen_at, first_seen_env, last_seen_at, resolved_at, consecutive_clean_runs)
       VALUES ($1, $2::uuid, $3, $4, $5, NOW(), $6, NOW(), NULL, 0)
       ON CONFLICT (signature)
       DO UPDATE SET
         last_seen_at = NOW(),
         resolved_at = NULL,
         consecutive_clean_runs = 0`,
      [sig, projectId, def.type, routeKey, String(def.errorMessage || '').slice(0, 500), envTag]
    );
  }

  // 3. Resolution rule: signature absent on the same audited route for 2 consecutive replay-confirmed runs -> resolved_at = NOW()
  // Never resolve open defects when the run timed out or had incomplete coverage.
  const auditedRoutes = Array.from(routeKeys);
  if (
    auditedRoutes.length > 0 &&
    run?.status !== 'TIMED_OUT' &&
    run?.status !== 'COVERAGE_INCOMPLETE'
  ) {
    const openRows = await pool.query(
      `SELECT signature
       FROM defect_signatures
       WHERE project_id = $1::uuid
         AND resolved_at IS NULL
         AND route_key = ANY($2::text[])`,
      [projectId, auditedRoutes]
    );
    for (const row of openRows.rows) {
      if (!seenSignatures.has(row.signature)) {
        await pool.query(
          `UPDATE defect_signatures
           SET consecutive_clean_runs = consecutive_clean_runs + 1,
               resolved_at = CASE
                 WHEN consecutive_clean_runs + 1 >= 2 THEN NOW()
                 ELSE NULL
               END
           WHERE signature = $1`,
          [row.signature]
        );
      }
    }
  }

  // 4. Aggregate HTTP latency samples into endpoint_latency_daily log-bucket histograms
  /** @type {Map<string, { endpointTemplate: string; method: string; buckets: number[]; count: number }>} */
  const latencyAgg = new Map();
  for (const step of run?.steps || []) {
    const events = [
      ...(step?.snapshotBefore?.networkEvents || []),
      ...(step?.snapshotAfter?.networkEvents || []),
    ];
    for (const evt of events) {
      if (!evt?.url) continue;
      const endpointTemplate = engine.normalizeEndpointTemplate(evt.url);
      const method = String(evt.method || 'GET').toUpperCase();
      const key = `${method} ${endpointTemplate}`;
      const existing = latencyAgg.get(key) || {
        endpointTemplate,
        method,
        buckets: engine.createEmptyLatencyBuckets(),
        count: 0,
      };
      existing.buckets = engine.recordLatencySample(existing.buckets, Number(evt.durationMs || 0));
      existing.count += 1;
      latencyAgg.set(key, existing);
    }
  }

  for (const item of latencyAgg.values()) {
    const existingRow = await pool.query(
      `SELECT buckets, count
       FROM endpoint_latency_daily
       WHERE project_id = $1::uuid
         AND endpoint_template = $2
         AND method = $3
         AND day = $4::date`,
      [projectId, item.endpointTemplate, item.method, targetDay]
    );
    const mergedBuckets =
      existingRow.rows.length > 0
        ? engine.mergeLatencyBuckets([existingRow.rows[0].buckets, item.buckets])
        : item.buckets;
    const totalCount =
      existingRow.rows.length > 0
        ? Number(existingRow.rows[0].count || 0) + item.count
        : item.count;

    await pool.query(
      `INSERT INTO endpoint_latency_daily (project_id, endpoint_template, method, day, buckets, count)
       VALUES ($1::uuid, $2, $3, $4::date, $5::int[], $6)
       ON CONFLICT (project_id, endpoint_template, method, day)
       DO UPDATE SET
         buckets = EXCLUDED.buckets,
         count = EXCLUDED.count`,
      [projectId, item.endpointTemplate, item.method, targetDay, mergedBuckets, totalCount]
    );
  }
}

/**
 * Fetches persisted analytics tables for a project & window directly via SQL and
 * computes honest Quality metrics (never fabricated/extrapolated).
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} pool
 * @param {{ projectId: string; windowDays: 7 | 30 | 90; engine: any; now?: Date }} opts
 */
export async function fetchQualityAnalyticsFromPostgres(
  pool,
  { projectId, windowDays, engine, now = new Date() }
) {
  const sigRes = await pool.query(
    `SELECT signature, project_id, vector, route_key, first_seen_at, first_seen_env, last_seen_at, resolved_at
     FROM defect_signatures
     WHERE project_id = $1::uuid
       AND (first_seen_at >= ($2::timestamptz - make_interval(days => $3))
            OR (resolved_at IS NOT NULL AND resolved_at >= ($2::timestamptz - make_interval(days => $3))))`,
    [projectId, now.toISOString(), windowDays]
  );

  const routeRes = await pool.query(
    `SELECT route_key, runs, failures, replay_flips
     FROM route_stats
     WHERE project_id = $1::uuid
       AND day >= ($2::date - $3::int)`,
    [projectId, now.toISOString().slice(0, 10), windowDays]
  );

  const latencyRes = await pool.query(
    `SELECT endpoint_template, method, buckets, count
     FROM endpoint_latency_daily
     WHERE project_id = $1::uuid
       AND day >= ($2::date - $3::int)`,
    [projectId, now.toISOString().slice(0, 10), windowDays]
  );

  const signatures = sigRes.rows.map((r) => ({
    signature: r.signature,
    projectId: r.project_id,
    vector: r.vector,
    routeKey: r.route_key,
    firstSeenAt: new Date(r.first_seen_at).toISOString(),
    firstSeenEnv: r.first_seen_env,
    lastSeenAt: new Date(r.last_seen_at).toISOString(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
    verified: true,
  }));

  const routeStats = routeRes.rows.map((r) => ({
    routeKey: r.route_key,
    runs: Number(r.runs || 0),
    failures: Number(r.failures || 0),
    replayFlips: Number(r.replay_flips || 0),
  }));

  const latencyRows = latencyRes.rows.map((r) => ({
    endpointTemplate: r.endpoint_template,
    method: r.method,
    buckets: Array.isArray(r.buckets) ? r.buckets.map(Number) : [],
    count: Number(r.count || 0),
  }));

  return engine.buildQualityAnalyticsSummary({
    windowDays,
    signatures,
    routeStats,
    latencyRows,
    now,
  });
}

/**
 * Loads aggregated per-route run/failure/flip statistics over the trailing window so
 * `replayGate` / `flakeMemory` escalates genuinely flaky routes (`3/3` replays).
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} pool
 * @param {string} projectId
 * @param {number} [windowDays]
 */
export async function fetchRouteStatsForProject(pool, projectId, windowDays = 30) {
  const res = await pool.query(
    `SELECT route_key,
            SUM(runs)::int AS runs,
            SUM(failures)::int AS failures,
            SUM(replay_flips)::int AS replay_flips
     FROM route_stats
     WHERE project_id = $1::uuid
       AND day >= (CURRENT_DATE - $2::int)
     GROUP BY route_key`,
    [projectId, windowDays]
  );

  /** @type {Record<string, { routeKey: string; runs: number; failures: number; replayFlips: number }>} */
  const out = {};
  for (const row of res.rows) {
    const routeKey = String(row.route_key || '/');
    out[routeKey] = {
      routeKey,
      runs: Number(row.runs || 0),
      failures: Number(row.failures || 0),
      replayFlips: Number(row.replay_flips || 0),
    };
  }
  return out;
}

/**
 * Returns active non-expired policy-suppressed defect signatures for a project
 * (`false_positive`, `third_party_noise`, `accepted_risk`).
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} pool
 * @param {string} projectId
 * @returns {Promise<string[]>}
 */
export async function fetchSuppressedSignaturesForProject(pool, projectId) {
  const res = await pool.query(
    `SELECT signature
     FROM defect_signatures
     WHERE project_id = $1::uuid
       AND disposition IN ('false_positive', 'third_party_noise', 'accepted_risk')
       AND (suppressed_until IS NULL OR suppressed_until > NOW())`,
    [projectId]
  );
  return res.rows.map((r) => String(r.signature));
}

/**
 * Updates (or inserts when metadata is supplied) a defect signature's human triage disposition
 * (`open`, `confirmed_bug`, `fixed_via_proposal`, `false_positive`, `third_party_noise`, `accepted_risk`).
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> }} pool
 * @param {{
 *   projectId: string;
 *   signature: string;
 *   disposition: string;
 *   note?: string | null;
 *   suppressedUntil?: string | null;
 *   actorId?: string | null;
 *   vector?: string | null;
 *   routeKey?: string | null;
 *   normalizedMessage?: string | null;
 * }} params
 */
export async function updateDefectDispositionSql(pool, params) {
  if (params.vector && params.routeKey) {
    const res = await pool.query(
      `INSERT INTO defect_signatures (
         signature, project_id, vector, route_key, normalized_message,
         disposition, disposition_note, suppressed_until, disposition_by, disposition_updated_at
       )
       VALUES ($2, $1::uuid, $7, $8, $9, $3, $4, $5::timestamptz, $6::uuid, NOW())
       ON CONFLICT (signature)
       DO UPDATE SET
         disposition = EXCLUDED.disposition,
         disposition_note = COALESCE(EXCLUDED.disposition_note, defect_signatures.disposition_note),
         suppressed_until = EXCLUDED.suppressed_until,
         disposition_by = COALESCE(EXCLUDED.disposition_by, defect_signatures.disposition_by),
         disposition_updated_at = NOW()
       RETURNING signature, project_id, disposition, suppressed_until, disposition_updated_at`,
      [
        params.projectId,
        params.signature,
        params.disposition,
        params.note ?? null,
        params.suppressedUntil ?? null,
        params.actorId ?? null,
        params.vector,
        params.routeKey,
        params.normalizedMessage || '',
      ]
    );
    return res.rows[0] ?? null;
  }

  const res = await pool.query(
    `UPDATE defect_signatures
     SET disposition = $3,
         disposition_note = COALESCE($4, disposition_note),
         suppressed_until = $5::timestamptz,
         disposition_by = COALESCE($6::uuid, disposition_by),
         disposition_updated_at = NOW()
     WHERE project_id = $1::uuid
       AND signature = $2
     RETURNING signature, project_id, disposition, suppressed_until, disposition_updated_at`,
    [
      params.projectId,
      params.signature,
      params.disposition,
      params.note ?? null,
      params.suppressedUntil ?? null,
      params.actorId ?? null,
    ]
  );
  return res.rows[0] ?? null;
}
