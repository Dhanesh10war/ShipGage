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
 * Verifies bearer authorization header if QAFORGE_WORKER_SECRET is configured on the worker.
 * Fails closed when NODE_ENV === 'production' unless QAFORGE_ALLOW_UNAUTHENTICATED === 'true'.
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isAuthorizedWorkerRequest(headers, env = process.env) {
  const expectedSecret = env.QAFORGE_WORKER_SECRET?.trim();
  if (!expectedSecret) {
    if (env.NODE_ENV === 'production' && env.QAFORGE_ALLOW_UNAUTHENTICATED !== 'true') {
      return false;
    }
    return true;
  }
  const rawAuth =
    headers['authorization'] || headers['Authorization'] || headers['x-qaforge-secret'] || '';
  const token = String(Array.isArray(rawAuth) ? rawAuth[0] : rawAuth)
    .replace(/^Bearer\s+/i, '')
    .trim();
  return token === expectedSecret;
}

/**
 * Simple in-memory fixed-window rate limiter to protect Playwright workers from burst abuse.
 * @param {Map<string, { count: number; resetAt: number }>} buckets
 * @param {string} clientKey
 * @param {{ limit?: number; windowMs?: number; now?: number }} [opts]
 * @returns {{ allowed: boolean; retryAfterSec: number }}
 */
export function checkRateLimitBucket(buckets, clientKey, opts = {}) {
  const limit = opts.limit ?? 30;
  const windowMs = opts.windowMs ?? 60_000;
  const now = opts.now ?? Date.now();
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
