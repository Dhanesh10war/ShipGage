import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer } from 'vite';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function main() {
  const vite = await createServer({
    root: projectRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/api/pay') {
      res.statusCode = reqUrl.searchParams.get('mode') === 'fixed' ? 200 : 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify(
          res.statusCode === 200
            ? { ok: true, status: 'paid' }
            : { error: 'PAYMENT_GATEWAY_TIMEOUT' }
        )
      );
      return;
    }

    const fixedMode = reqUrl.searchParams.get('mode') === 'fixed';
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html>
<html lang="en"><head><title>Checkout Spec Target</title></head>
<body>
  <label for="billing-email">Billing Email</label>
  <input id="billing-email" type="email" />
  <button type="button" onclick="fetch('/api/pay${fixedMode ? '?mode=fixed' : ''}', { method: 'POST' })">Complete Checkout</button>
</body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  const tmpDir = fs.mkdtempSync(path.join(projectRoot, '.qaforge-spec-verify-'));
  try {
    const { runPlaywrightAudit } = /** @type {typeof import('../src/engine/playwrightRunner')} */ (
      await vite.ssrLoadModule('/src/engine/playwrightRunner.ts')
    );
    const { resolveChromiumExecutable } =
      /** @type {typeof import('../src/engine/telemetryCollector')} */ (
        await vite.ssrLoadModule('/src/engine/telemetryCollector.ts')
      );

    // 1. Audit the broken target to synthesize a real Network500 .spec.ts regression script
    const auditRun = await runPlaywrightAudit(
      {
        id: 'spec-verify',
        name: 'Checkout Spec Target',
        baseUrl: `http://127.0.0.1:${port}/?mode=broken`,
        allowedDomains: ['127.0.0.1'],
        destructiveActionsBlocked: true,
        createdAt: new Date().toISOString(),
      },
      { viewport: { width: 1280, height: 800 }, captureScreenshots: false }
    );

    const netScript = auditRun.scripts.find((s) => s.fileName.includes('network500'));
    if (!netScript) {
      throw new Error('Expected QAForge to synthesize a Network500 .spec.ts script');
    }

    // 2. Point the synthesized script at the fixed build (?mode=fixed) and execute via `npx playwright test`
    const fixedUrlCode = netScript.codeContent.split('/?mode=broken').join('/?mode=fixed');
    const specPath = path.join(tmpDir, netScript.fileName);
    const configPath = path.join(tmpDir, 'playwright.config.mjs');
    const executablePath = resolveChromiumExecutable();

    fs.writeFileSync(specPath, fixedUrlCode, 'utf8');
    fs.writeFileSync(
      configPath,
      `export default {
  use: {
    headless: true,
    launchOptions: ${executablePath ? JSON.stringify({ executablePath }) : '{}'},
  },
};
`,
      'utf8'
    );

    const playwrightBin = path.join(projectRoot, 'node_modules', '.bin', 'playwright');
    const { stdout } = await execFileAsync(
      playwrightBin,
      ['test', specPath, '--config', configPath],
      {
        cwd: projectRoot,
      }
    );

    if (!stdout.includes('1 passed')) {
      throw new Error(`Expected synthesized spec to pass via playwright test:\n${stdout}`);
    }

    console.log(
      `[PASS] Executed synthesized script ${netScript.fileName} via Playwright Test runner (1 passed)`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
