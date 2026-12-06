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
 * @param {Record<string, string | string[] | undefined>} headers
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isAuthorizedWorkerRequest(headers, env = process.env) {
  const expectedSecret = env.QAFORGE_WORKER_SECRET?.trim();
  if (!expectedSecret) {
    return true;
  }
  const rawAuth =
    headers['authorization'] || headers['Authorization'] || headers['x-qaforge-secret'] || '';
  const token = String(Array.isArray(rawAuth) ? rawAuth[0] : rawAuth)
    .replace(/^Bearer\s+/i, '')
    .trim();
  return token === expectedSecret;
}
