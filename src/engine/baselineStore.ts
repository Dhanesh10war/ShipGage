import type { VisualMaskRect } from '../types';
import { sha256HexSync } from './defectSignature';
import { diffPngDataUrls } from './playwrightPngDiff';

export type BaselineStatus = 'candidate' | 'approved' | 'superseded' | 'rejected';

export interface VisualBaselineRecord {
  projectId: string;
  routeKey: string;
  viewport: string;
  browser: string;
  status: BaselineStatus;
  r2Key: string;
  sha256: string;
  masks: VisualMaskRect[];
  approvedBy?: string | null;
  approvedAt?: string | null;
  sourceJobId?: string | null;
  screenshotDataUrl?: string;
}

export interface SqlQueryable {
  query: (
    sql: string,
    params?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export interface BaselineEvaluationResult {
  outcome: 'baseline_pending' | 'match' | 'regression';
  candidate?: VisualBaselineRecord;
  approved?: VisualBaselineRecord;
  mismatchPct?: number;
  heatmapDataUrl?: string;
}

/**
 * Evaluates a rendered route screenshot strictly against the locked `approved` baseline for
 * `(projectId, routeKey, viewport, browser)`. If no approved baseline exists, creates a
 * `candidate` and reports `baseline_pending` — never a pass and never a failure.
 */
export function evaluateAgainstLockedBaseline(params: {
  projectId: string;
  routeKey: string;
  viewport: string;
  browser?: string;
  screenshotDataUrl: string;
  approvedBaseline: VisualBaselineRecord | null;
  sourceJobId?: string | null;
  r2KeyPrefix?: string;
  thresholdPct?: number;
}): BaselineEvaluationResult {
  const browser = params.browser || 'chromium';
  const sha256 = sha256HexSync(params.screenshotDataUrl);
  const r2Key = `${params.r2KeyPrefix || 'baselines'}/${params.projectId}/${sha256}.png`;

  if (!params.approvedBaseline || params.approvedBaseline.status !== 'approved') {
    return {
      outcome: 'baseline_pending',
      candidate: {
        projectId: params.projectId,
        routeKey: params.routeKey,
        viewport: params.viewport,
        browser,
        status: 'candidate',
        r2Key,
        sha256,
        masks: [],
        sourceJobId: params.sourceJobId ?? null,
        screenshotDataUrl: params.screenshotDataUrl,
      },
    };
  }

  const approvedDataUrl = params.approvedBaseline.screenshotDataUrl;
  if (!approvedDataUrl) {
    return {
      outcome: 'baseline_pending',
      approved: params.approvedBaseline,
    };
  }

  const diff = diffPngDataUrls(approvedDataUrl, params.screenshotDataUrl, 32, {
    masks: params.approvedBaseline.masks,
  });
  if (!diff) {
    return {
      outcome: 'regression',
      approved: params.approvedBaseline,
      mismatchPct: 100,
    };
  }

  const maxAllowed = params.thresholdPct ?? 0.5;
  if (diff.mismatchPct > maxAllowed) {
    return {
      outcome: 'regression',
      approved: params.approvedBaseline,
      mismatchPct: diff.mismatchPct,
      heatmapDataUrl: diff.heatmapDataUrl,
      candidate: {
        projectId: params.projectId,
        routeKey: params.routeKey,
        viewport: params.viewport,
        browser,
        status: 'candidate',
        r2Key,
        sha256,
        masks: params.approvedBaseline.masks,
        sourceJobId: params.sourceJobId ?? null,
        screenshotDataUrl: params.screenshotDataUrl,
      },
    };
  }

  return {
    outcome: 'match',
    approved: params.approvedBaseline,
    mismatchPct: diff.mismatchPct,
    heatmapDataUrl: diff.heatmapDataUrl,
  };
}

/**
 * Loads all currently locked `'approved'` baselines for a `(projectId, browser)` pair.
 */
export async function loadApprovedBaselinesForProjectSql(
  db: SqlQueryable,
  projectId: string,
  browser = 'chromium'
): Promise<VisualBaselineRecord[]> {
  const res = await db.query(
    `SELECT project_id, route_key, viewport, browser, r2_key, sha256, masks, approved_by, approved_at, source_job_id
     FROM visual_baselines
     WHERE project_id = $1::uuid
       AND browser = $2
       AND status = 'approved'`,
    [projectId, browser]
  );

  return res.rows.map((row) => ({
    projectId: String(row.project_id),
    routeKey: String(row.route_key),
    viewport: String(row.viewport),
    browser: String(row.browser || browser),
    status: 'approved',
    r2Key: String(row.r2_key),
    sha256: String(row.sha256),
    masks: Array.isArray(row.masks) ? (row.masks as VisualMaskRect[]) : [],
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    approvedAt: row.approved_at ? String(row.approved_at) : null,
    sourceJobId: row.source_job_id ? String(row.source_job_id) : null,
  }));
}

/**
 * Inserts or updates a `candidate` visual baseline in PostgreSQL.
 */
export async function upsertCandidateBaselineSql(
  db: SqlQueryable,
  record: VisualBaselineRecord
): Promise<void> {
  await db.query(
    `INSERT INTO visual_baselines (
       project_id, route_key, viewport, browser, status, r2_key, sha256, masks, source_job_id
     )
     VALUES ($1::uuid, $2, $3, $4, 'candidate', $5, $6, $7::jsonb, $8::uuid)
     ON CONFLICT (project_id, route_key, viewport, browser, sha256)
     DO UPDATE SET masks = EXCLUDED.masks`,
    [
      record.projectId,
      record.routeKey,
      record.viewport,
      record.browser,
      record.r2Key,
      record.sha256,
      JSON.stringify(record.masks || []),
      record.sourceJobId ?? null,
    ]
  );
}

/**
 * Atomically approves a baseline `(projectId, routeKey, viewport, browser, sha256)` inside a
 * serialized transaction (`pg_advisory_xact_lock`) so concurrent approvals leave exactly ONE
 * `'approved'` row and mark the prior approved baseline `'superseded'`.
 */
export async function approveVisualBaselineAtomically(
  connectClient: () => Promise<SqlQueryable & { release?: () => void }>,
  params: {
    projectId: string;
    routeKey: string;
    viewport: string;
    browser?: string;
    sha256: string;
    actorId: string;
    masks?: VisualMaskRect[];
  }
): Promise<{ approvedSha: string }> {
  const client = await connectClient();
  const browser = params.browser || 'chromium';
  const lockScope = `${params.projectId}|${params.routeKey}|${params.viewport}|${browser}`;

  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockScope]);
    await client.query(
      `UPDATE visual_baselines
       SET status = 'superseded'
       WHERE project_id = $1::uuid
         AND route_key = $2
         AND viewport = $3
         AND browser = $4
         AND status = 'approved'
         AND sha256 <> $5`,
      [params.projectId, params.routeKey, params.viewport, browser, params.sha256]
    );
    const updated = await client.query(
      `UPDATE visual_baselines
       SET status = 'approved',
           approved_by = $6::uuid,
           approved_at = NOW(),
           masks = COALESCE($7::jsonb, masks)
       WHERE project_id = $1::uuid
         AND route_key = $2
         AND viewport = $3
         AND browser = $4
         AND sha256 = $5
       RETURNING sha256`,
      [
        params.projectId,
        params.routeKey,
        params.viewport,
        browser,
        params.sha256,
        params.actorId,
        params.masks ? JSON.stringify(params.masks) : null,
      ]
    );
    if ((updated.rowCount ?? updated.rows.length) === 0) {
      throw new Error(`Baseline candidate ${params.sha256} not found for approval`);
    }
    await client.query('COMMIT');
    return { approvedSha: params.sha256 };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release?.();
  }
}

/**
 * Rejects a baseline candidate so it is not automatically re-proposed unchanged.
 */
export async function rejectVisualBaselineSql(
  db: SqlQueryable,
  params: {
    projectId: string;
    routeKey: string;
    viewport: string;
    browser?: string;
    sha256: string;
  }
): Promise<boolean> {
  const res = await db.query(
    `UPDATE visual_baselines
     SET status = 'rejected'
     WHERE project_id = $1::uuid
       AND route_key = $2
       AND viewport = $3
       AND browser = $4
       AND sha256 = $5
       AND status IN ('candidate', 'superseded')
     RETURNING sha256`,
    [
      params.projectId,
      params.routeKey,
      params.viewport,
      params.browser || 'chromium',
      params.sha256,
    ]
  );
  return (res.rowCount ?? res.rows.length) > 0;
}
