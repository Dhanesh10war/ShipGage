// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import * as engine from '../../src/engine/workerBundleEntry';
import { createControlServer } from '../../worker/control/server.mjs';
import { formatStructuredLog, redactLogPayload } from '../../worker/telemetry/observability.mjs';

describe('Worker Readiness Probes & Structured Redacting Logging', () => {
  it('redacts tokens, secrets, passwords, and sensitive headers from structured JSON logs', () => {
    const rawLine = formatStructuredLog('error', 'worker_dispatch_failed', {
      traceId: 'trace-1234',
      authorization: 'Bearer secret-jwt-abc',
      targetUrl: 'https://staging.example.com/callback?token=supersecret123&page=1',
      nested: {
        password: 'MyPlainPassword!',
        ok: true,
      },
    });

    const parsed = JSON.parse(rawLine);
    expect(parsed.level).toBe('error');
    expect(parsed.event).toBe('worker_dispatch_failed');
    expect(parsed.trace_id).toBe('trace-1234');
    expect(parsed.authorization).toBe('[redacted]');
    expect(parsed.targetUrl).toContain('token=[redacted]');
    expect(parsed.targetUrl).toContain('page=1');
    expect(parsed.nested.password).toBe('[redacted]');
    expect(parsed.nested.ok).toBe(true);

    const scrubbedStr = redactLogPayload('Basic dXNlcjpwYXNz token=my-secret-value');
    expect(scrubbedStr).toBe('Basic [redacted] token=[redacted]');
  });

  it('returns 503 on /readyz and /api/health when Postgres dependency probe fails', async () => {
    const failingPool = {
      query: vi.fn().mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:5432')),
    };

    const { server } = createControlServer({
      engine,
      pool: failingPool,
      env: { NODE_ENV: 'test', QAFORGE_WORKER_SECRET: 'test-worker-secret' },
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const readyRes = await fetch(`http://127.0.0.1:${port}/readyz`);
      const readyJson = await readyRes.json();
      expect(readyRes.status).toBe(503);
      expect(readyJson.ok).toBe(false);
      expect(readyJson.dbReachable).toBe(false);

      const apiHealthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      const apiHealthJson = await apiHealthRes.json();
      expect(apiHealthRes.status).toBe(503);
      expect(apiHealthJson.ok).toBe(false);

      // Recover pool and confirm 200 readiness
      failingPool.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
      const recoveredRes = await fetch(`http://127.0.0.1:${port}/readyz`);
      const recoveredJson = await recoveredRes.json();
      expect(recoveredRes.status).toBe(200);
      expect(recoveredJson.ok).toBe(true);
      expect(recoveredJson.dbReachable).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
