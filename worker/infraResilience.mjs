import { checkRateLimitBucket } from './kmsVault.mjs';

/**
 * Server-side circuit breaker (CLOSED / OPEN / HALF_OPEN) for worker downstream integrations
 * (Supabase PostgREST, GitHub API, Slack webhooks, Redis rate-limit store).
 *
 * @param {string} name
 * @param {{ failureThreshold?: number; resetTimeoutMs?: number; now?: () => number }} [opts]
 */
export function createServiceCircuitBreaker(name, opts = {}) {
  const failureThreshold = Math.max(1, opts.failureThreshold ?? 3);
  const resetTimeoutMs = Math.max(500, opts.resetTimeoutMs ?? 30_000);
  const now = opts.now ?? (() => Date.now());

  /** @type {'CLOSED' | 'OPEN' | 'HALF_OPEN'} */
  let state = 'CLOSED';
  let consecutiveFailures = 0;
  let openedAt = 0;

  function getSnapshot() {
    const t = now();
    if (state === 'OPEN') {
      const elapsed = t - openedAt;
      if (elapsed >= resetTimeoutMs) {
        state = 'HALF_OPEN';
      } else {
        return {
          name,
          state: /** @type {const} */ ('OPEN'),
          consecutiveFailures,
          retryAfterMs: Math.max(0, resetTimeoutMs - elapsed),
        };
      }
    }
    return { name, state, consecutiveFailures, retryAfterMs: 0 };
  }

  function recordSuccess() {
    state = 'CLOSED';
    consecutiveFailures = 0;
    openedAt = 0;
  }

  function recordFailure() {
    const snap = getSnapshot();
    consecutiveFailures += 1;
    if (snap.state === 'HALF_OPEN' || consecutiveFailures >= failureThreshold) {
      state = 'OPEN';
      openedAt = now();
    }
  }

  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function execute(fn) {
    const snap = getSnapshot();
    if (snap.state === 'OPEN') {
      throw new Error(
        `Circuit breaker OPEN for downstream "${name}" — retry in ${Math.max(1, Math.ceil(snap.retryAfterMs / 1000))}s.`
      );
    }
    try {
      const res = await fn();
      recordSuccess();
      return res;
    } catch (err) {
      recordFailure();
      throw err;
    }
  }

  return {
    getSnapshot,
    recordSuccess,
    recordFailure,
    execute,
  };
}

/**
 * Bounded in-memory TTL cache for worker metadata and billing status reads.
 * @param {{ defaultTtlMs?: number; maxEntries?: number; now?: () => number }} [opts]
 */
export function createTtlCache(opts = {}) {
  const defaultTtlMs = Math.max(500, opts.defaultTtlMs ?? 15_000);
  const maxEntries = Math.max(10, opts.maxEntries ?? 500);
  const now = opts.now ?? (() => Date.now());
  /** @type {Map<string, { value: any; expiresAt: number }>} */
  const store = new Map();

  /**
   * @param {string} key
   */
  function get(key) {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (now() >= entry.expiresAt) {
      store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  /**
   * @param {string} key
   * @param {any} value
   * @param {number} [ttlMs]
   */
  function set(key, value, ttlMs = defaultTtlMs) {
    if (store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
    store.set(key, { value, expiresAt: now() + Math.max(100, ttlMs) });
  }

  /**
   * @param {string} key
   */
  function invalidate(key) {
    store.delete(key);
  }

  function size() {
    const t = now();
    for (const [k, v] of store) {
      if (t >= v.expiresAt) store.delete(k);
    }
    return store.size;
  }

  return { get, set, invalidate, size };
}

/**
 * Distributed fixed-window rate limiter supporting Upstash Redis REST API across multi-replica workers,
 * falling back seamlessly to bounded per-instance buckets when Redis is unconfigured or tripped open.
 *
 * @param {{
 *   memoryBuckets: Map<string, { count: number; resetAt: number }>;
 *   clientKey: string;
 *   limit?: number;
 *   windowMs?: number;
 *   redisUrl?: string;
 *   redisToken?: string;
 *   circuitBreaker?: ReturnType<typeof createServiceCircuitBreaker>;
 *   fetchFn?: typeof fetch;
 * }} params
 * @returns {Promise<{ allowed: boolean; retryAfterSec: number; source: 'redis' | 'memory' }>}
 */
export async function checkDistributedRateLimit(params) {
  const limit = Math.max(1, params.limit ?? 30);
  const windowMs = Math.max(1000, params.windowMs ?? 60_000);
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const redisUrl = params.redisUrl?.trim().replace(/\/+$/, '');
  const redisToken = params.redisToken?.trim();
  const fetchFn = params.fetchFn ?? globalThis.fetch;

  if (redisUrl && redisToken && typeof fetchFn === 'function') {
    const bucketKey = `qaforge:ratelimit:${params.clientKey}:${Math.floor(Date.now() / windowMs)}`;
    const runRedisPipeline = async () => {
      const res = await fetchFn(`${redisUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${redisToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', bucketKey],
          ['EXPIRE', bucketKey, windowSec, 'NX'],
        ]),
      });
      if (!res.ok) {
        throw new Error(`Redis rate-limit error HTTP ${res.status}`);
      }
      const data = /** @type {Array<{ result?: number }>} */ (await res.json());
      const count = Number(data?.[0]?.result ?? 1);
      return {
        allowed: count <= limit,
        retryAfterSec: count <= limit ? 0 : windowSec,
        source: /** @type {const} */ ('redis'),
      };
    };

    try {
      return params.circuitBreaker
        ? await params.circuitBreaker.execute(runRedisPipeline)
        : await runRedisPipeline();
    } catch {
      // Fall back to in-memory limiter when Redis is unreachable or circuit-open
    }
  }

  const local = checkRateLimitBucket(params.memoryBuckets, params.clientKey, { limit, windowMs });
  return { ...local, source: 'memory' };
}
