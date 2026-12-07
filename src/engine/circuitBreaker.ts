export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class CircuitOpenError extends Error {
  readonly serviceName: string;
  readonly retryAfterMs: number;

  constructor(serviceName: string, retryAfterMs: number) {
    super(
      `Circuit breaker OPEN for "${serviceName}" — retry in ${Math.max(1, Math.ceil(retryAfterMs / 1000))}s.`
    );
    this.name = 'CircuitOpenError';
    this.serviceName = serviceName;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  resetTimeoutMs?: number;
  now?: () => number;
}

/**
 * Fault-isolation circuit breaker preventing cascading hangs against unhealthy remote workers or APIs.
 */
export class CircuitBreaker {
  readonly name: string;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly now: () => number;
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAt = 0;

  constructor(name: string, options: CircuitBreakerOptions = {}) {
    this.name = name;
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 3);
    this.resetTimeoutMs = Math.max(500, options.resetTimeoutMs ?? 30_000);
    this.now = options.now ?? (() => Date.now());
  }

  getState(): {
    state: CircuitState;
    consecutiveFailures: number;
    retryAfterMs: number;
  } {
    const t = this.now();
    if (this.state === 'OPEN') {
      const elapsed = t - this.openedAt;
      if (elapsed >= this.resetTimeoutMs) {
        this.state = 'HALF_OPEN';
        return {
          state: 'HALF_OPEN',
          consecutiveFailures: this.consecutiveFailures,
          retryAfterMs: 0,
        };
      }
      return {
        state: 'OPEN',
        consecutiveFailures: this.consecutiveFailures,
        retryAfterMs: Math.max(0, this.resetTimeoutMs - elapsed),
      };
    }
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      retryAfterMs: 0,
    };
  }

  recordSuccess(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = 0;
  }

  recordFailure(): void {
    const current = this.getState().state;
    this.consecutiveFailures += 1;
    if (current === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = this.now();
    }
  }

  reset(): void {
    this.recordSuccess();
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    const snapshot = this.getState();
    if (snapshot.state === 'OPEN') {
      throw new CircuitOpenError(this.name, snapshot.retryAfterMs);
    }
    try {
      const result = await fn();
      this.recordSuccess();
      return result;
    } catch (err) {
      this.recordFailure();
      throw err;
    }
  }
}

/**
 * Wraps `fetch` with a deterministic timeout via AbortController, combining optional caller AbortSignal.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs?: number; fetchFn?: typeof fetch } = {}
): Promise<Response> {
  const { timeoutMs = 15_000, fetchFn = globalThis.fetch, signal: callerSignal, ...rest } = init;
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms (${url})`));
  }, timeoutMs);

  try {
    return await fetchFn(url, { ...rest, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}
