import crypto from 'node:crypto';

const EXPIRY_PRESET_MS = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

/**
 * Generates a cryptographically strong 32-byte base64url share token + its SHA-256 hex digest.
 * Only `tokenHash` is persisted in Postgres.
 */
export function generateShareTokenPair() {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  return { token, tokenHash };
}

/**
 * Produces a short non-PII SHA-256 prefix for `/signup?ref=share&d=<defectIdHash>` attribution.
 *
 * @param {string} defectId
 * @returns {string}
 */
export function hashDefectIdForAttribution(defectId) {
  return crypto
    .createHash('sha256')
    .update(String(defectId || ''))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Constant-time SHA-256 hex comparison for token lookup verification.
 *
 * @param {string} expectedHex
 * @param {string} providedHex
 * @returns {boolean}
 */
export function constantTimeHashEqual(expectedHex, providedHex) {
  if (typeof expectedHex !== 'string' || typeof providedHex !== 'string') return false;
  if (expectedHex.length !== 64 || providedHex.length !== 64) return false;
  return crypto.timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(providedHex, 'hex'));
}

/**
 * Creates an immutable, scrubbed JSON share snapshot uploaded to R2 and records a hashed
 * token entry in `share_links`. Returns the raw share token once.
 *
 * @param {{
 *   pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
 *   r2Config: any;
 *   engine: any;
 *   projectId: string;
 *   defect: any;
 *   script?: any;
 *   createdBy?: string | null;
 *   expiryPreset?: '24h' | '7d' | '30d';
 *   shareBaseUrl?: string;
 *   artifactKeys?: { videoKey?: string; heatmapKey?: string; screenshotKeys?: string[] };
 *   fetchFn?: typeof fetch;
 * }} opts
 */
export async function createShareLinkRecord(opts) {
  const preset =
    opts.expiryPreset === '24h' || opts.expiryPreset === '30d' ? opts.expiryPreset : '7d';
  const ttlMs = EXPIRY_PRESET_MS[preset];
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + ttlMs);
  const shareId = crypto.randomUUID();
  const { token, tokenHash } = generateShareTokenPair();
  const snapshotR2Key = `shares/${opts.projectId}/${shareId}.json`;

  const scrubbedSnapshot = opts.engine.scrubSecrets({
    defectId: opts.defect.id,
    defectIdHash: hashDefectIdForAttribution(opts.defect.id),
    routeKey:
      opts.defect.routeKey || opts.engine.normalizeEndpointTemplate(opts.defect.pageUrl || '/'),
    type: opts.defect.type,
    severity: opts.defect.severity,
    errorMessage: opts.defect.errorMessage,
    pageUrl: opts.defect.pageUrl,
    failingLocator: opts.defect.failingLocator,
    rootCause: opts.defect.rootCause || null,
    steps: opts.defect.reproductionSteps || [],
    script: opts.script
      ? {
          fileName: opts.script.fileName,
          scriptTitle: opts.script.scriptTitle,
          codeContent: opts.script.codeContent,
        }
      : undefined,
    artifactKeys: {
      videoKey: opts.artifactKeys?.videoKey || null,
      heatmapKey: opts.artifactKeys?.heatmapKey || null,
      screenshotKeys: Array.isArray(opts.artifactKeys?.screenshotKeys)
        ? opts.artifactKeys.screenshotKeys
        : [],
    },
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });

  await opts.engine.uploadBytesToR2({
    config: opts.r2Config,
    objectKey: snapshotR2Key,
    body: new TextEncoder().encode(JSON.stringify(scrubbedSnapshot)),
    contentType: 'application/json; charset=utf-8',
    fetchFn: opts.fetchFn,
  });

  await opts.pool.query(
    `INSERT INTO share_links
       (id, token_hash, defect_id, project_id, created_by, created_at, expires_at, snapshot_r2_key)
     VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::timestamptz, $7::timestamptz, $8)`,
    [
      shareId,
      tokenHash,
      opts.defect.id,
      opts.projectId,
      opts.createdBy || null,
      createdAt.toISOString(),
      expiresAt.toISOString(),
      snapshotR2Key,
    ]
  );

  const base = (opts.shareBaseUrl || '').replace(/\/+$/, '');
  const sharePath = `/share/${token}`;
  return {
    id: shareId,
    token,
    sharePath,
    shareUrl: base ? `${base}${sharePath}` : sharePath,
    expiresAt: expiresAt.toISOString(),
    snapshotR2Key,
  };
}

/**
 * Resolves a share token (`GET /api/share/:token`) with uniform constant-time rejection
 * across nonexistent, expired, and revoked tokens (`404 { error: "Share link not found" }`).
 * On valid links, increments `view_count`, loads the immutable R2 snapshot, and mints fresh
 * 10-minute (`600s`) presigned GET URLs.
 *
 * @param {{
 *   pool: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };
 *   r2Config: any;
 *   engine: any;
 *   token: string;
 *   minFloorMs?: number;
 *   fetchFn?: typeof fetch;
 * }} opts
 */
export async function resolveShareLinkSnapshot(opts) {
  const startedAt = Date.now();
  const minFloorMs = opts.minFloorMs ?? 4;
  const finishWithFloor = async (/** @type {any} */ result) => {
    const elapsed = Date.now() - startedAt;
    if (elapsed < minFloorMs) {
      await new Promise((r) => setTimeout(r, minFloorMs - elapsed));
    }
    return result;
  };

  const tokenStr = typeof opts.token === 'string' ? opts.token.trim() : '';
  const candidateHash = crypto.createHash('sha256').update(tokenStr).digest('hex');

  const rowRes = await opts.pool.query(
    `SELECT id, token_hash, project_id, defect_id, expires_at, revoked_at, view_count, snapshot_r2_key
     FROM share_links
     WHERE token_hash = $1
     LIMIT 1`,
    [candidateHash]
  );

  const row = rowRes.rows[0] || null;
  const matchedHash =
    constantTimeHashEqual(row?.token_hash || candidateHash, candidateHash) && Boolean(row);
  const expired = row ? new Date(row.expires_at).getTime() <= Date.now() : true;
  const revoked = row ? row.revoked_at !== null : true;

  if (!tokenStr || !matchedHash || expired || revoked) {
    return finishWithFloor({
      ok: false,
      status: 404,
      body: { error: 'Share link not found' },
    });
  }

  const upd = await opts.pool.query(
    `UPDATE share_links SET view_count = view_count + 1 WHERE id = $1::uuid RETURNING view_count`,
    [row.id]
  );
  const viewCount = Number(upd.rows[0]?.view_count ?? row.view_count + 1);

  const snapshotFetchUrl = await opts.engine.createR2PresignedGetUrl({
    config: opts.r2Config,
    objectKey: row.snapshot_r2_key,
    expiresInSec: 120,
  });
  const fetchFn = opts.fetchFn || fetch;
  const snapRes = await fetchFn(snapshotFetchUrl);
  if (!snapRes.ok) {
    return finishWithFloor({
      ok: false,
      status: 404,
      body: { error: 'Share link not found' },
    });
  }
  const snapshotJson = /** @type {Record<string, any>} */ (await snapRes.json());
  const keys = snapshotJson.artifactKeys || {};

  const videoUrl = keys.videoKey
    ? await opts.engine.createR2PresignedGetUrl({
        config: opts.r2Config,
        objectKey: keys.videoKey,
        expiresInSec: 600,
      })
    : undefined;
  const heatmapUrl = keys.heatmapKey
    ? await opts.engine.createR2PresignedGetUrl({
        config: opts.r2Config,
        objectKey: keys.heatmapKey,
        expiresInSec: 600,
      })
    : undefined;
  const screenshotUrls = Array.isArray(keys.screenshotKeys)
    ? await Promise.all(
        keys.screenshotKeys.map((/** @type {string} */ k) =>
          opts.engine.createR2PresignedGetUrl({
            config: opts.r2Config,
            objectKey: k,
            expiresInSec: 600,
          })
        )
      )
    : [];

  return finishWithFloor({
    ok: true,
    status: 200,
    body: {
      ...snapshotJson,
      videoUrl,
      heatmapUrl,
      screenshotUrls,
      viewCount,
    },
  });
}

/**
 * Revokes an active share link so subsequent requests return 404 immediately.
 * Requires explicit `projectId` scoping to prevent cross-project IDOR revocation.
 *
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} pool
 * @param {{ id: string; projectId: string }} opts
 */
export async function revokeShareLinkRecord(pool, { id, projectId }) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error('Share link id is required.');
  }
  if (!projectId || typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('projectId is required to revoke a share link.');
  }
  const res = await pool.query(
    `UPDATE share_links SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE id = $1::uuid AND project_id = $2::uuid RETURNING id, revoked_at`,
    [id.trim(), projectId.trim()]
  );
  return {
    revoked: res.rows.length > 0,
    revokedAt: res.rows[0]?.revoked_at || null,
  };
}
