import crypto from 'node:crypto';

/**
 * Resolves the KMS / vault master secret used to unwrap envelope-kms project credentials
 * inside non-interactive remote Playwright workers.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [explicitSecret]
 * @returns {string | undefined}
 */
export function resolveWorkerSecretFromEnv(env = process.env, explicitSecret) {
  const candidates = [explicitSecret, env.QAFORGE_KMS_MASTER_KEY, env.QAFORGE_VAULT_SECRET];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

/**
 * Timing-safe string equality helper preventing length and token side-channel leaks.
 * Compares fixed-length SHA-256 digests via `crypto.timingSafeEqual`.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function constantTimeEqual(a, b) {
  const digestA = crypto.createHash('sha256').update(String(a), 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(String(b), 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Resolves the caller's authorization scope so low-privilege invite codes cannot
 * invoke privileged server-token or billing/cron operations.
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {Record<string, string | undefined>} [env]
 * @returns {'admin' | 'api_key' | 'early_access' | 'dev_open' | null}
 */
export function resolveWorkerAuthScope(headers, env = process.env) {
  const expectedSecret = env.QAFORGE_WORKER_SECRET?.trim();
  const rawHashList = env.QAFORGE_API_KEY_HASHES?.trim();
  const rawInviteCodes = env.QAFORGE_EARLY_ACCESS_CODES?.trim();
  const hasAnyConfiguredAuth = Boolean(expectedSecret || rawHashList || rawInviteCodes);

  if (!hasAnyConfiguredAuth) {
    return env.NODE_ENV !== 'production' ? 'dev_open' : null;
  }

  const rawAuth =
    headers['authorization'] ||
    headers['Authorization'] ||
    headers['x-qaforge-secret'] ||
    headers['x-qaforge-invite'] ||
    '';
  const token = String(Array.isArray(rawAuth) ? rawAuth[0] : rawAuth)
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (!token) return null;

  if (expectedSecret && constantTimeEqual(token, expectedSecret)) {
    return 'admin';
  }

  if (rawHashList) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const allowedHashes = rawHashList
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    for (const candidateHash of allowedHashes) {
      if (constantTimeEqual(tokenHash, candidateHash)) {
        return 'api_key';
      }
    }
  }

  if (rawInviteCodes) {
    const allowedCodes = rawInviteCodes
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const invite of allowedCodes) {
      if (constantTimeEqual(token, invite)) {
        return 'early_access';
      }
    }
  }

  return null;
}

/**
 * Verifies bearer authorization header if QAFORGE_WORKER_SECRET (or SHA-256 hashed CI API keys) is configured.
 * Production (NODE_ENV === 'production') always fails closed with HTTP 401 when unconfigured.
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isAuthorizedWorkerRequest(headers, env = process.env) {
  return resolveWorkerAuthScope(headers, env) !== null;
}

/**
 * Extracts client IP. Proxy forwarding headers (`cf-connecting-ip`, `x-forwarded-for`) are
 * trusted ONLY when `QAFORGE_TRUST_PROXY=true` so callers cannot spoof IPs directly.
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {string | undefined} socketAddress
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveClientIp(headers, socketAddress, env = process.env) {
  if (env?.QAFORGE_TRUST_PROXY === 'true') {
    const cfIp = headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
    const xff = headers['x-forwarded-for'];
    const xffStr = Array.isArray(xff) ? xff[0] : xff;
    if (typeof xffStr === 'string' && xffStr.trim()) {
      return xffStr.split(',')[0].trim();
    }
  }
  return String(socketAddress || 'unknown');
}

/**
 * Fixed-window rate limiter with bounded memory pruning to protect Playwright workers from burst abuse.
 * @param {Map<string, { count: number; resetAt: number }>} buckets
 * @param {string} clientKey
 * @param {{ limit?: number; windowMs?: number; now?: number }} [opts]
 * @returns {{ allowed: boolean; retryAfterSec: number }}
 */
export function checkRateLimitBucket(buckets, clientKey, opts = {}) {
  const limit = opts.limit ?? 30;
  const windowMs = opts.windowMs ?? 60_000;
  const now = opts.now ?? Date.now();

  if (buckets.size > 2000) {
    for (const [k, v] of buckets) {
      if (now >= v.resetAt) buckets.delete(k);
    }
  }

  const existing = buckets.get(clientKey);
  if (!existing || now >= existing.resetAt) {
    buckets.set(clientKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}
