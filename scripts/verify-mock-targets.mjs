import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function main() {
  const vite = await createServer({
    root: projectRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const { MOCK_TARGETS } = /** @type {typeof import('../src/data/mockTargets')} */ (
      await vite.ssrLoadModule('/src/data/mockTargets.ts')
    );
    const { runPlaywrightAudit } = /** @type {typeof import('../src/engine/playwrightRunner')} */ (
      await vite.ssrLoadModule('/src/engine/playwrightRunner.ts')
    );

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/api/pay') {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            error: 'PAYMENT_GATEWAY_TIMEOUT',
            message: 'Stripe upstream returned 500 Internal Server Error',
          })
        );
        return;
      }

      if (reqUrl.pathname === '/mpa') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html><head><title>MPA Home</title></head><body>
          <header>
            <nav>
              <button type="button" id="global-status" onclick="this.setAttribute('data-ping','1')">System Status</button>
              <a href="/mpa/pricing">Pricing</a>
              <a href="https://external-blocked.example.com/docs">External Docs</a>
            </nav>
          </header>
          <h1>Home</h1>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/mpa/pricing') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html><head><title>MPA Pricing</title>
          <style>
            .actions { position: relative; display: flex; gap: 24px; padding: 16px; }
            @media (max-width: 600px) {
              .actions { display: block; height: 120px; }
              #plan-pro { position: absolute; left: 16px; top: 16px; width: 200px; height: 40px; }
              #plan-ent { position: absolute; left: 60px; top: 24px; width: 360px; height: 40px; }
            }
          </style>
        </head><body>
          <header>
            <nav>
              <button type="button" id="global-status" onclick="this.setAttribute('data-ping','1')">System Status</button>
            </nav>
          </header>
          <h1>Pricing</h1>
          <div class="actions">
            <a id="plan-pro" href="/mpa/checkout">Go to Checkout</a>
            <button id="plan-ent" type="button" onclick="document.getElementById('note').textContent='Contacted'">Contact Sales</button>
          </div>
          <div id="note"></div>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/mpa/checkout') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html><head><title>MPA Checkout</title></head><body>
          <h1>Checkout</h1>
          <button id="pay-now" type="button" onclick="fetch('/api/pay', { method: 'POST' })">Complete Payment</button>
        </body></html>`);
        return;
      }

      if (reqUrl.pathname === '/spinner') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html><head><title>Spinner App</title></head><body>
          <h1>Sync Report</h1>
          <button id="sync-btn" type="button" onclick="document.getElementById('loader').setAttribute('aria-busy','true')">Start Sync</button>
          <div id="loader" role="progressbar"></div>
        </body></html>`);
        return;
      }

      const id = reqUrl.pathname.replace(/^\/+/, '');
      const target = MOCK_TARGETS.find((t) => t.id === id);
      if (!target) {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(target.html);
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    let passedAll = true;
    try {
      for (const target of MOCK_TARGETS) {
        const url = `http://127.0.0.1:${port}/${target.id}`;
        const run = await runPlaywrightAudit(
          {
            id: `e2e-${target.id}`,
            name: target.name,
            baseUrl: url,
            allowedDomains: ['127.0.0.1'],
            destructiveActionsBlocked: true,
            createdAt: new Date().toISOString(),
          },
          {
            viewport: { width: 390, height: 844 },
          }
        );

        const okStatus = run.status === target.expectedOutcome;
        const verifiedDefects = run.defects.filter(
          (d) => d.verificationStatus === 'VERIFIED_DEFECT'
        );
        console.log(
          `[${okStatus ? 'PASS' : 'FAIL'}] ${target.name} -> status=${run.status} (expected ${target.expectedOutcome}), verifiedDefects=${verifiedDefects.length}, scripts=${run.scripts.length}, duration=${run.durationMs}ms`
        );
        for (const d of verifiedDefects) {
          console.log(`   -> ${d.type} (${d.reproductionCount}/2 replays): ${d.errorMessage}`);
        }
        if (!okStatus) passedAll = false;
        if (target.expectedOutcome === 'FAILED' && verifiedDefects.length === 0) {
          passedAll = false;
        }
      }

      // Multi-page BFS + Desktop/Mobile responsive sweep verification
      const mpaRun = await runPlaywrightAudit(
        {
          id: 'e2e-mpa-bfs',
          name: 'Multi-Page Responsive App',
          baseUrl: `http://127.0.0.1:${port}/mpa`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        {
          maxPages: 10,
        }
      );

      const mpaVerified = mpaRun.defects.filter((d) => d.verificationStatus === 'VERIFIED_DEFECT');
      const hasNetwork500 = mpaVerified.some((d) => d.type === 'Network500');
      const hasMobileVisual = mpaVerified.some(
        (d) => d.type === 'VisualOverlap' && d.visualEvidence?.viewport.width === 390
      );
      const crawledAll3 = mpaRun.pagesCrawledCount >= 3;
      const deduplicatedNav = mpaRun.logs.some((l) =>
        l.includes('Deduplicated shared global nav control')
      );
      const hasPngScreenshots = mpaVerified.every(
        (d) =>
          typeof d.screenshotUrl === 'string' &&
          d.screenshotUrl.startsWith('data:image/png;base64,')
      );
      const mpaOk =
        mpaRun.status === 'FAILED' &&
        crawledAll3 &&
        hasNetwork500 &&
        hasMobileVisual &&
        deduplicatedNav &&
        hasPngScreenshots;
      console.log(
        `[${mpaOk ? 'PASS' : 'FAIL'}] Multi-Page BFS + Desktop/Mobile Sweep -> pages=${mpaRun.pagesCrawledCount}, verifiedDefects=${mpaVerified.length} (network500=${hasNetwork500}, mobile390Visual=${hasMobileVisual}, navDedup=${deduplicatedNav}, pngScreenshots=${hasPngScreenshots}), duration=${mpaRun.durationMs}ms`
      );
      for (const d of mpaVerified) {
        console.log(`   -> ${d.type} (${d.reproductionCount}/2 replays): ${d.errorMessage}`);
      }
      if (!mpaOk) passedAll = false;

      // Infinite Spinner Detection verification
      const spinnerRun = await runPlaywrightAudit(
        {
          id: 'e2e-spinner',
          name: 'Infinite Spinner App',
          baseUrl: `http://127.0.0.1:${port}/spinner`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        { viewport: { width: 1280, height: 800 } }
      );
      const spinnerDefect = spinnerRun.defects.find(
        (d) =>
          d.verificationStatus === 'VERIFIED_DEFECT' &&
          d.type === 'DeadEnd' &&
          /spinner/i.test(d.errorMessage)
      );
      const spinnerOk = spinnerRun.status === 'FAILED' && Boolean(spinnerDefect);
      console.log(
        `[${spinnerOk ? 'PASS' : 'FAIL'}] Infinite Spinner Detection -> status=${spinnerRun.status}, defect=${spinnerDefect?.errorMessage ?? 'none'}`
      );
      if (!spinnerOk) passedAll = false;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    if (!passedAll) {
      process.exitCode = 1;
    }
  } finally {
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
