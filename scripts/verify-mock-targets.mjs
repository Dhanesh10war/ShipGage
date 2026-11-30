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
