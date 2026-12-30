// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { BrowserPool, sharedBrowserPool } from '../../src/engine/browserPool';
import { CrawlSetupCache } from '../../src/engine/crawlCache';
import { verifyDefectWithReplayGate } from '../../src/engine/replayGate';
import { runPlaywrightAudit } from '../../src/engine/playwrightRunner';

function createFakeBrowser(id: number, onClose: (id: number) => void): Browser {
  let connected = true;
  return {
    isConnected: () => connected,
    close: async () => {
      connected = false;
      onClose(id);
    },
    disconnect: () => {
      connected = false;
    },
  } as unknown as Browser;
}

describe('Core Engine Optimization: BrowserPool & CrawlSetupCache', () => {
  let targetServer: http.Server;
  let targetUrl = '';

  beforeAll(async () => {
    targetServer = http.createServer((_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        `<!doctype html><html lang="en"><head><title>Pool Target</title></head><body><main><h1>OK</h1><button type="button">Inspect</button></main></body></html>`
      );
    });
    await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve(undefined)));
    const addr = targetServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    targetUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await sharedBrowserPool.closeAll();
    await new Promise((resolve) => targetServer.close(() => resolve(undefined)));
  });

  it('reuses warm browsers, defers close until active leases finish, and recovers disconnected processes', async () => {
    let nextId = 1;
    const closedIds: number[] = [];
    const created: Array<{ id: number; browser: Browser & { disconnect?: () => void } }> = [];

    const pool = new BrowserPool({
      maxJobsPerBrowser: 2,
      maxBrowserAgeMs: 60_000,
      launcher: async () => {
        const id = nextId++;
        const browser = createFakeBrowser(id, (cid) => closedIds.push(cid)) as Browser & {
          disconnect?: () => void;
        };
        created.push({ id, browser });
        return browser;
      },
    });

    // Acquire 2 leases concurrently against browser #1
    const l1 = await pool.acquire();
    const l2 = await pool.acquire();
    expect(l1.warmReused).toBe(false);
    expect(l2.warmReused).toBe(true);
    expect(pool.getStats().coldStarts).toBe(1);
    expect(pool.getStats().warmReuses).toBe(1);

    // 3rd acquire sees uses === maxJobsPerBrowser (2), so it retires #1 only once both leases release and launches #2
    const l3 = await pool.acquire();
    expect(l3.warmReused).toBe(false);
    expect(pool.getStats().coldStarts).toBe(2);
    expect(closedIds).toEqual([]); // deferred until l1 & l2 both release

    await l1.release();
    expect(closedIds).toEqual([]);
    await l2.release();
    expect(closedIds).toEqual([1]);

    // Simulate crash on browser #2 before next acquire -> pool detects disconnected and launches #3
    created[1].browser.disconnect?.();
    await l3.release();
    const l4 = await pool.acquire();
    expect(l4.warmReused).toBe(false);
    expect(pool.getStats().coldStarts).toBe(3);

    await l4.release();
    await pool.closeAll();
  });

  it('caches parsed auth setups via bounded LRU + TTL CrawlSetupCache', () => {
    const cache = new CrawlSetupCache({ maxEntries: 2, ttlMs: 10_000 });
    const rawAuth = JSON.stringify({
      cookies: [{ name: 'sid', value: 'abc', domain: '127.0.0.1', path: '/' }],
    });

    const a1 = cache.getOrParseAuth('proj-1', 'http://127.0.0.1', rawAuth);
    const a2 = cache.getOrParseAuth('proj-1', 'http://127.0.0.1', rawAuth);
    expect(a1.cookieCount).toBe(1);
    expect(a2).toBe(a1);
    expect(cache.getStats().misses).toBe(1);
    expect(cache.getStats().hits).toBe(1);

    // Fill past maxEntries=2 and confirm LRU eviction preserves newest entry
    cache.getOrParseAuth('proj-2', 'http://127.0.0.1', rawAuth);
    cache.getOrParseAuth('proj-3', 'http://127.0.0.1', rawAuth);
    expect(cache.getStats().size).toBe(2);
  });

  it('cuts browser acquisition startup time when pooling real Chromium contexts vs cold launches', async () => {
    const project = {
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Pool Bench Target',
      baseUrl: targetUrl,
      allowedDomains: ['127.0.0.1'],
      destructiveActionsBlocked: true,
      createdAt: new Date().toISOString(),
    };

    const coldRun = await runPlaywrightAudit(project, {
      reuseBrowserPool: false,
      allowPrivateTargets: true,
      maxPages: 1,
      maxActionsPerPage: 0,
      captureScreenshots: false,
      recordVideo: false,
    });
    expect(coldRun.startupMetrics?.warmReused).toBe(false);

    const warmInit = await runPlaywrightAudit(project, {
      reuseBrowserPool: true,
      allowPrivateTargets: true,
      maxPages: 1,
      maxActionsPerPage: 0,
      captureScreenshots: false,
      recordVideo: false,
    });
    expect(warmInit.startupMetrics?.warmReused).toBe(false);

    const warmHit = await runPlaywrightAudit(project, {
      reuseBrowserPool: true,
      allowPrivateTargets: true,
      maxPages: 1,
      maxActionsPerPage: 0,
      captureScreenshots: false,
      recordVideo: false,
    });
    expect(warmHit.startupMetrics?.warmReused).toBe(true);
    expect(warmHit.startupMetrics?.acquireMs ?? 999).toBeLessThan(
      Math.max(15, coldRun.startupMetrics?.acquireMs ?? 0)
    );
  }, 45_000);

  it('pre-warms BrowserPool cleanly and runs parallel 2/2 replay verification concurrently', async () => {
    let launched = 0;
    const pool = new BrowserPool({
      maxJobsPerBrowser: 5,
      launcher: async () => {
        launched += 1;
        return createFakeBrowser(launched, () => {});
      },
    });
    await Promise.all([pool.warmup(), pool.warmup()]);
    expect(launched).toBe(1);

    const lease = await pool.acquire();
    expect(lease.warmReused).toBe(true);
    expect(launched).toBe(1);
    await lease.release();
    await pool.closeAll();

    let inFlight = 0;
    let peakInFlight = 0;
    const gate = await verifyDefectWithReplayGate({
      candidate: {
        type: 'Network500',
        severity: 'HIGH',
        pageUrl: targetUrl,
        failingLocator: "page.getByRole('button', { name: 'Pay' })",
        signature: 'Network500:POST:/api/pay',
        errorMessage: 'HTTP 500 on POST /api/pay',
        reproductionSteps: [],
        snapshots: [],
      },
      testRunId: 'run-par',
      defectId: 'def-par-1',
      parallel: true,
      replayExecutor: async () => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 25));
        inFlight -= 1;
        return { reproduced: true };
      },
    });
    expect(peakInFlight).toBe(2);
    expect(gate.verificationStatus).toBe('VERIFIED_DEFECT');
    expect(gate.reproductionCount).toBe(2);
  });
});
