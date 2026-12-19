/**
 * Server-side strict input validation & mass-assignment allowlisting for QAForge Control Plane.
 * All public/protected JSON endpoints use these helpers to coerce types, bound ranges,
 * strip unexpected properties, and emit deterministic HTTP 400/413 client errors.
 */

export class HttpInputError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message
   */
  constructor(statusCode, message) {
    super(message);
    this.name = 'HttpInputError';
    this.statusCode = statusCode;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_HASH_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const ATTRIBUTION_REF_RE = /^[a-z0-9_-]{1,32}$/i;
const ATTRIBUTION_HASH_RE = /^[a-f0-9]{8,64}$/i;
const STRIPE_CUSTOMER_RE = /^cus_[A-Za-z0-9_]{4,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Safely decodes URL path components, returning null instead of throwing `URIError`.
 *
 * @param {string} raw
 * @returns {string | null}
 */
export function safeDecodeUriComponent(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * @param {unknown} val
 * @returns {val is Record<string, any>}
 */
function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

/**
 * Strips prototype-pollution keys recursively from plain objects.
 *
 * @param {Record<string, any>} obj
 * @param {string[]} allowedKeys
 * @returns {Record<string, any>}
 */
function pickAllowedKeys(obj, allowedKeys) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const key of allowedKeys) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
}

/**
 * Parses a raw HTTP request Buffer as a plain JSON object. Rejects arrays, primitives,
 * or malformed syntax with HTTP 400 (`HttpInputError`).
 *
 * @param {Buffer} rawBody
 * @returns {Record<string, any>}
 */
export function parseJsonObject(rawBody) {
  const text = rawBody.toString('utf8').trim();
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpInputError(400, 'Malformed JSON request body.');
  }
  if (!isPlainObject(parsed)) {
    throw new HttpInputError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

/**
 * Validates UUID format (v1-v8).
 *
 * @param {unknown} val
 * @returns {val is string}
 */
export function isValidUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

/**
 * Validates HTTP(S) Host header for constructing callback URLs cleanly without header injection.
 *
 * @param {string | undefined} hostHeader
 * @returns {string}
 */
export function sanitizeHostHeader(hostHeader) {
  const candidate = String(hostHeader || '')
    .split(',')[0]
    .trim();
  if (/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(candidate)) {
    return candidate;
  }
  return '127.0.0.1';
}

/**
 * Enforces HTTPS scheme on billing/redirect URLs (allowing `http://localhost` & `127.0.0.1` in non-prod).
 *
 * @param {unknown} rawUrl
 * @param {string} fieldName
 * @param {boolean} allowHttpLocal
 * @returns {string}
 */
export function assertSafeRedirectUrl(rawUrl, fieldName, allowHttpLocal) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.length > 2048) {
    throw new HttpInputError(400, `Invalid ${fieldName}.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HttpInputError(400, `Malformed URL for ${fieldName}.`);
  }
  const isLocalHttp =
    allowHttpLocal &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new HttpInputError(400, `${fieldName} must use HTTPS.`);
  }
  return parsed.toString();
}

/**
 * Strict allowlist for audit project configuration passed into Playwright runs and DB persistence.
 *
 * @param {unknown} rawProject
 * @returns {Record<string, any>}
 */
export function sanitizeProjectInput(rawProject) {
  if (!isPlainObject(rawProject)) {
    throw new HttpInputError(400, 'Missing project object.');
  }
  if (typeof rawProject.baseUrl !== 'string' || !rawProject.baseUrl.trim()) {
    throw new HttpInputError(400, 'Missing project.baseUrl');
  }
  if (rawProject.baseUrl.length > 2048) {
    throw new HttpInputError(400, 'project.baseUrl exceeds max length.');
  }
  const out = pickAllowedKeys(rawProject, [
    'id',
    'orgId',
    'name',
    'baseUrl',
    'githubRepo',
    'allowedDomains',
    'destructiveActionsBlocked',
    'slackWebhookUrl',
    'scheduleCron',
    'authMode',
    'encryptedStorageState',
    'kmsWrappedDek',
    'vaultKeyVersion',
    'autoLogin',
    'headers',
    'flows',
    'allowTransactionalFlows',
    'createdAt',
  ]);
  if (typeof out.name === 'string') out.name = out.name.slice(0, 255);
  if (typeof out.baseUrl === 'string') out.baseUrl = out.baseUrl.trim();
  if (Array.isArray(out.allowedDomains)) {
    out.allowedDomains = out.allowedDomains
      .filter((/** @type {unknown} */ d) => typeof d === 'string' && d.trim().length > 0)
      .slice(0, 32)
      .map((/** @type {string} */ d) => d.trim().slice(0, 255));
  }
  return out;
}

/**
 * Strict allowlist & numeric clamping for engine options (blocks callers overriding
 * `workerSecret`, `allowPrivateTargets`, `geminiApiKey`, or internal callbacks).
 *
 * @param {unknown} rawOptions
 * @returns {Record<string, any>}
 */
export function allowlistAuditOptions(rawOptions) {
  if (!isPlainObject(rawOptions)) return {};
  /** @type {Record<string, any>} */
  const out = {};
  if (typeof rawOptions.maxPages === 'number' && Number.isFinite(rawOptions.maxPages)) {
    out.maxPages = Math.max(1, Math.min(50, Math.floor(rawOptions.maxPages)));
  }
  if (
    typeof rawOptions.maxActionsPerPage === 'number' &&
    Number.isFinite(rawOptions.maxActionsPerPage)
  ) {
    out.maxActionsPerPage = Math.max(1, Math.min(40, Math.floor(rawOptions.maxActionsPerPage)));
  }
  if (
    rawOptions.triggerType === 'MANUAL' ||
    rawOptions.triggerType === 'CI_PULL_REQUEST' ||
    rawOptions.triggerType === 'CI_DEPLOYMENT' ||
    rawOptions.triggerType === 'SCHEDULED'
  ) {
    out.triggerType = rawOptions.triggerType;
  }
  if (
    rawOptions.environment === 'pr' ||
    rawOptions.environment === 'preview' ||
    rawOptions.environment === 'staging' ||
    rawOptions.environment === 'production'
  ) {
    out.environment = rawOptions.environment;
  }
  if (typeof rawOptions.releaseSha === 'string' && rawOptions.releaseSha.trim()) {
    out.releaseSha = rawOptions.releaseSha.trim().slice(0, 128);
  }
  if (typeof rawOptions.githubRepo === 'string' && rawOptions.githubRepo.trim()) {
    out.githubRepo = rawOptions.githubRepo.trim().slice(0, 255);
  }
  if (typeof rawOptions.prHeadBranch === 'string' && rawOptions.prHeadBranch.trim()) {
    out.prHeadBranch = rawOptions.prHeadBranch.trim().slice(0, 255);
  }
  if (typeof rawOptions.headSha === 'string' && rawOptions.headSha.trim()) {
    out.headSha = rawOptions.headSha.trim().slice(0, 128);
  }
  if (typeof rawOptions.prNumber === 'number' && Number.isInteger(rawOptions.prNumber)) {
    out.prNumber = Math.max(1, Math.min(1_000_000, rawOptions.prNumber));
  }
  if (typeof rawOptions.allowTransactionalFlows === 'boolean') {
    out.allowTransactionalFlows = rawOptions.allowTransactionalFlows;
  }
  if (typeof rawOptions.recordVideo === 'boolean') {
    out.recordVideo = rawOptions.recordVideo;
  }
  if (typeof rawOptions.captureScreenshots === 'boolean') {
    out.captureScreenshots = rawOptions.captureScreenshots;
  }
  if (typeof rawOptions.enableEngineV2 === 'boolean') {
    out.enableEngineV2 = rawOptions.enableEngineV2;
  }
  if (typeof rawOptions.maxDepth === 'number' && Number.isFinite(rawOptions.maxDepth)) {
    out.maxDepth = Math.max(1, Math.min(8, Math.floor(rawOptions.maxDepth)));
  }
  if (rawOptions.viewport === 'desktop' || rawOptions.viewport === 'mobile') {
    out.viewport = rawOptions.viewport;
  } else if (isPlainObject(rawOptions.viewport)) {
    const w = Number(rawOptions.viewport.width);
    const h = Number(rawOptions.viewport.height);
    if (Number.isFinite(w) && Number.isFinite(h)) {
      out.viewport = {
        width: Math.max(280, Math.min(3840, Math.floor(w))),
        height: Math.max(320, Math.min(2160, Math.floor(h))),
      };
    }
  }
  return out;
}

/**
 * Validates `/api/attribution` body.
 *
 * @param {Record<string, any>} body
 */
export function validateAttributionInput(body) {
  const ref = typeof body.ref === 'string' && body.ref.trim() ? body.ref.trim() : 'share';
  if (!ATTRIBUTION_REF_RE.test(ref)) {
    throw new HttpInputError(400, 'Invalid attribution ref parameter.');
  }
  const rawHash = typeof body.defectIdHash === 'string' ? body.defectIdHash.trim() : '';
  if (rawHash && !ATTRIBUTION_HASH_RE.test(rawHash)) {
    throw new HttpInputError(400, 'Invalid defectIdHash format.');
  }
  return { ref, defectIdHash: rawHash };
}

/**
 * Validates `/billing/checkout` request body.
 *
 * @param {Record<string, any>} body
 * @param {boolean} allowHttpLocal
 */
export function validateBillingCheckoutInput(body, allowHttpLocal) {
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  if (!orgId || orgId.length > 128) {
    throw new HttpInputError(400, 'Missing or invalid orgId.');
  }
  const planTier =
    body.planTier === 'growth' || body.planTier === 'enterprise' || body.planTier === 'starter'
      ? body.planTier
      : '';
  if (!planTier) {
    throw new HttpInputError(400, 'Invalid planTier (expected starter, growth, or enterprise).');
  }
  let orgEmail;
  if (body.orgEmail !== undefined) {
    if (typeof body.orgEmail !== 'string' || !EMAIL_RE.test(body.orgEmail.trim())) {
      throw new HttpInputError(400, 'Invalid orgEmail format.');
    }
    orgEmail = body.orgEmail.trim().slice(0, 254);
  }
  const successUrl = assertSafeRedirectUrl(body.successUrl, 'successUrl', allowHttpLocal);
  const cancelUrl = assertSafeRedirectUrl(body.cancelUrl, 'cancelUrl', allowHttpLocal);
  return { orgId, orgEmail, planTier, successUrl, cancelUrl };
}

/**
 * Validates `/billing/portal` request body.
 *
 * @param {Record<string, any>} body
 * @param {boolean} allowHttpLocal
 */
export function validateBillingPortalInput(body, allowHttpLocal) {
  const customerId = typeof body.customerId === 'string' ? body.customerId.trim() : '';
  if (!customerId || !STRIPE_CUSTOMER_RE.test(customerId)) {
    throw new HttpInputError(400, 'Missing or invalid Stripe customerId.');
  }
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const returnUrl = assertSafeRedirectUrl(body.returnUrl, 'returnUrl', allowHttpLocal);
  return { customerId, orgId, returnUrl };
}

/**
 * Validates `/api/baselines/approve` and `/api/baselines/reject` inputs.
 *
 * @param {Record<string, any>} body
 */
export function validateBaselineInput(body) {
  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
  const routeKey = typeof body.routeKey === 'string' ? body.routeKey.trim() : '';
  const viewport = typeof body.viewport === 'string' ? body.viewport.trim() : '';
  const sha256 = typeof body.sha256 === 'string' ? body.sha256.trim() : '';
  const browser =
    body.browser === 'firefox' || body.browser === 'webkit' || body.browser === 'chromium'
      ? body.browser
      : 'chromium';

  if (!projectId || !routeKey || !viewport || !sha256) {
    throw new HttpInputError(400, 'Missing projectId, routeKey, viewport, or sha256');
  }
  if (!isValidUuid(projectId)) {
    throw new HttpInputError(400, 'Invalid projectId UUID.');
  }
  if (routeKey.length > 256 || viewport.length > 64 || !SAFE_HASH_ID_RE.test(sha256)) {
    throw new HttpInputError(400, 'Invalid baseline routeKey, viewport, or sha256 digest.');
  }
  const actorId = isValidUuid(body.actorId)
    ? body.actorId.trim()
    : '00000000-0000-0000-0000-000000000000';
  const masks = Array.isArray(body.masks) ? body.masks.slice(0, 50) : undefined;
  return { projectId, routeKey, viewport, browser, sha256, actorId, masks };
}

/**
 * Validates `/api/share` creation payload.
 *
 * @param {Record<string, any>} body
 * @param {boolean} allowHttpLocal
 */
export function validateShareCreateInput(body, allowHttpLocal) {
  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
  if (!isValidUuid(projectId)) {
    throw new HttpInputError(400, 'Missing or invalid projectId UUID.');
  }
  if (!isPlainObject(body.defect)) {
    throw new HttpInputError(400, 'Missing defect object payload.');
  }
  const expiryPreset =
    body.expiryPreset === '24h' || body.expiryPreset === '7d' || body.expiryPreset === '30d'
      ? body.expiryPreset
      : '7d';
  const shareBaseUrl = body.shareBaseUrl
    ? assertSafeRedirectUrl(body.shareBaseUrl, 'shareBaseUrl', allowHttpLocal)
    : undefined;
  const createdBy = isValidUuid(body.createdBy) ? body.createdBy.trim() : null;
  const script = isPlainObject(body.script) ? body.script : undefined;
  const artifactKeys = isPlainObject(body.artifactKeys) ? body.artifactKeys : undefined;
  return {
    projectId,
    defect: body.defect,
    script,
    createdBy,
    expiryPreset,
    shareBaseUrl,
    artifactKeys,
  };
}

const VALID_DISPOSITIONS = new Set([
  'open',
  'confirmed_bug',
  'fixed_via_proposal',
  'false_positive',
  'third_party_noise',
  'accepted_risk',
]);

/**
 * Validates `/api/defects/disposition` input for closed-loop human triage feedback.
 *
 * @param {Record<string, any>} body
 */
export function validateDefectDispositionInput(body) {
  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
  if (!isValidUuid(projectId)) {
    throw new HttpInputError(400, 'Missing or invalid projectId UUID.');
  }
  const signature = typeof body.signature === 'string' ? body.signature.trim() : '';
  if (!signature || signature.length > 128 || !SAFE_HASH_ID_RE.test(signature)) {
    throw new HttpInputError(400, 'Missing or invalid defect signature hash.');
  }
  const disposition = typeof body.disposition === 'string' ? body.disposition.trim() : '';
  if (!VALID_DISPOSITIONS.has(disposition)) {
    throw new HttpInputError(400, 'Invalid defect disposition.');
  }
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null;
  const actorId = isValidUuid(body.actorId) ? body.actorId.trim() : null;
  let suppressedUntil = null;
  if (typeof body.suppressedUntil === 'string' && body.suppressedUntil.trim()) {
    const parsed = new Date(body.suppressedUntil.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new HttpInputError(400, 'Invalid suppressedUntil ISO timestamp.');
    }
    suppressedUntil = parsed.toISOString();
  }
  const vector =
    typeof body.vector === 'string' && body.vector.trim() ? body.vector.trim().slice(0, 64) : null;
  const routeKey =
    typeof body.routeKey === 'string' && body.routeKey.trim()
      ? body.routeKey.trim().slice(0, 256)
      : null;
  const normalizedMessage =
    typeof body.normalizedMessage === 'string' ? body.normalizedMessage.slice(0, 500) : null;
  return {
    projectId,
    signature,
    disposition,
    note,
    actorId,
    suppressedUntil,
    vector,
    routeKey,
    normalizedMessage,
  };
}
