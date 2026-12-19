import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { REPO_ROOT } from './lib/testInfra.mjs';

const execFileAsync = promisify(execFile);

async function main() {
  const {
    BUILT_IN_CART_FLOW,
    BUILT_IN_CHECKOUT_FLOW,
    compareRgbaPixelBuffers,
    decodePngRgba,
    replayFlowStepFromCheckpoint,
    resolveChromiumExecutable,
    runPlaywrightAudit,
    runStatefulFlow,
    waitForFontsAndFreezeAnimations,
  } = await import(path.join(REPO_ROOT, 'dist-worker', 'engine.mjs'));
  // 1. Cross-origin iframe fixture server (different port = different origin!)
  const iframeServer = http.createServer((_req, res) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html><body>
      <h2>Embedded Payment Frame</h2>
      <button id="unlabeled-iframe-btn" type="button" style="width:40px;height:24px;"></button>
    </body></html>`);
  });
  await new Promise((resolve) => iframeServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  const iframePort = /** @type {import('node:net').AddressInfo} */ (iframeServer.address()).port;

  // 2. Main shop fixture app with:
  //    - Open Shadow DOM + GraphQL 200 error trigger + cross-origin iframe + private metadata iframe
  //    - Broken cart quantity calculation (/shop) + Stripe payment boundary (/checkout)
  const appServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/graphql') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/graphql-response+json');
      res.end(
        JSON.stringify({
          data: null,
          errors: [{ message: 'Inventory locked', path: ['cart'], extensions: { code: 'LOCKED' } }],
        })
      );
      return;
    }

    if (reqUrl.pathname === '/shop') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html>
<html><body>
  <h1>Broken Cart Shop</h1>
  <div>Cart Items: <span data-testid="cart-count">0</span></div>
  <button data-testid="add-to-cart" type="button" onclick="
    document.querySelector('[data-testid=cart-count]').textContent = '1';
    document.querySelector('[data-testid=line-item-subtotal]').textContent = '$25.00';
    document.querySelector('[data-testid=cart-total]').textContent = '$25.00';
  ">Add to Cart</button>
  <input data-testid="cart-qty" type="number" value="1" oninput="
    // Bug: updates subtotal but forgets to update cart-total!
    document.querySelector('[data-testid=line-item-subtotal]').textContent = '$' + (Number(this.value || 1) * 25).toFixed(2);
  " />
  <span data-testid="line-item-subtotal">$0.00</span>
  <span data-testid="cart-total">$0.00</span>
  <a data-testid="checkout-cta" href="/checkout">Checkout</a>
  <button data-testid="remove-item" type="button">Remove</button>
</body></html>`);
      return;
    }

    if (reqUrl.pathname === '/checkout') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(`<!doctype html>
<html><body>
  <h1>Checkout Payment</h1>
  <input type="hidden" name="stripePublishableKey" value="pk_live_real_key_never_submit" />
  <button data-testid="pay-button" type="button" onclick="window.__PAID__ = true;">Pay $50</button>
</body></html>`);
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html>
<html lang="en"><head><title>Engine v2 Fixture</title></head>
<body>
  <div id="shadow-mount"></div>
  <iframe name="cross-pay" src="http://127.0.0.1:${iframePort}/"></iframe>
  <iframe name="ssrf-meta" src="http://169.254.169.254/latest/meta-data/"></iframe>
  <script>
    const host = document.getElementById('shadow-mount');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<button id="gql-trigger" type="button">Load GraphQL</button>';
    root.getElementById('gql-trigger').addEventListener('click', () => {
      fetch('/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationName: 'LoadCart', query: '{ cart { id } }' })
      });
    });
  </script>
</body></html>`);
  });

  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  const appPort = /** @type {import('node:net').AddressInfo} */ (appServer.address()).port;
  const appOrigin = `http://127.0.0.1:${appPort}`;

  const tmpMapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-smap-cli-'));

  try {
    // Test A: Full Engine v2 Chromium audit catching cross-origin iframe A11y + GraphQL 200 error + SSRF iframe gap
    const run = await runPlaywrightAudit(
      {
        id: 'proj-eng-v2',
        name: 'Engine V2 App',
        baseUrl: `${appOrigin}/`,
        allowedDomains: ['127.0.0.1'],
        destructiveActionsBlocked: true,
        createdAt: new Date().toISOString(),
      },
      {
        enableEngineV2: true,
        allowPrivateTargets: true,
        maxPages: 2,
        maxActionsPerPage: 3,
        recordVideo: false,
        captureScreenshots: true,
      }
    );

    const hasProtocolDefect = run.defects.some(
      (/** @type {any} */ d) => d.type === 'ProtocolError'
    );
    const hasIframeA11y = run.defects.some(
      (/** @type {any} */ d) =>
        d.type === 'A11yViolation' && String(d.failingLocator || '').includes('frameLocator')
    );
    const hasSsrfIframeGap = run.coverageGaps?.some(
      (/** @type {any} */ g) => g.type === 'ssrf_blocked_iframe'
    );

    if (!hasProtocolDefect) {
      throw new Error(
        `Expected GraphQL HTTP 200 ProtocolError defect, got defects=${JSON.stringify(run.defects.map((/** @type {any} */ d) => d.type))}`
      );
    }
    if (!hasIframeA11y) {
      throw new Error(
        `Expected cross-origin iframe A11yViolation with frameLocator, got ${JSON.stringify(run.defects)}`
      );
    }
    if (!hasSsrfIframeGap) {
      throw new Error(`Expected ssrf_blocked_iframe coverage gap for 169.254.169.254 iframe`);
    }

    // Test B: Stateful Cart flow catches total bug + isolates failing step replay via checkpoint + stops before payment
    const executablePath = resolveChromiumExecutable();
    const browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    try {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(`${appOrigin}/shop`, { waitUntil: 'domcontentloaded' });
      const cartRes = await runStatefulFlow({
        page,
        context: ctx,
        flow: BUILT_IN_CART_FLOW,
        baseUrl: `${appOrigin}/shop`,
      });
      if (cartRes.status !== 'failed' || cartRes.candidates.length !== 1) {
        throw new Error(
          `Expected BUILT_IN_CART_FLOW to catch quantity/total mismatch, got ${JSON.stringify(cartRes)}`
        );
      }
      const failedStep = cartRes.stepResults.find((/** @type {any} */ s) => !s.passed);
      const replayRes = await replayFlowStepFromCheckpoint({
        browser,
        url: `${appOrigin}/shop`,
        step: BUILT_IN_CART_FLOW.steps[1],
        checkpointState: failedStep?.checkpointState,
      });
      if (!replayRes.reproduced) {
        throw new Error(`Expected checkpoint replay to reproduce broken cart total bug`);
      }

      await page.goto(`${appOrigin}/shop`, { waitUntil: 'domcontentloaded' });
      const checkoutRes = await runStatefulFlow({
        page,
        context: ctx,
        flow: BUILT_IN_CHECKOUT_FLOW,
        baseUrl: `${appOrigin}/shop`,
        allowTransactionalFlows: false,
      });
      if (checkoutRes.status !== 'stopped_before_transaction') {
        throw new Error(`Expected checkout flow to stop before payment, got ${checkoutRes.status}`);
      }
      const paidFlag = await page.evaluate(() => Boolean(/** @type {any} */ (window).__PAID__));
      if (paidFlag) {
        throw new Error('Payment button was clicked despite stopped_before_transaction guard!');
      }

      // Deterministic web fonts ready + animation freeze screenshot stability test
      await waitForFontsAndFreezeAnimations(page);
      const buf1 = await page.screenshot({ type: 'png' });
      const buf2 = await page.screenshot({ type: 'png' });
      const img1 = decodePngRgba(buf1);
      const img2 = decodePngRgba(buf2);
      if (!img1 || !img2) throw new Error('Unable to decode screenshots');
      const diff = compareRgbaPixelBuffers(img1.rgba, img2.rgba, img1.width, img1.height, 16);
      if (diff.mismatchPct !== 0) {
        throw new Error(
          `Expected 0% diff after fonts.ready + animation freeze, got ${diff.mismatchPct}%`
        );
      }
      await ctx.close();
    } finally {
      await browser.close();
    }

    // Test C: qaforge-agent sourcemaps upload CLI (--dry-run)
    fs.writeFileSync(path.join(tmpMapDir, 'app.js'), 'console.log(1);');
    fs.writeFileSync(
      path.join(tmpMapDir, 'app.js.map'),
      JSON.stringify({ version: 3, sources: ['src/app.ts'], names: [], mappings: 'AAAA' })
    );
    const cliOut = await execFileAsync(process.execPath, [
      path.join(REPO_ROOT, 'scripts', 'qaforge-agent.mjs'),
      'sourcemaps',
      'upload',
      '--release',
      'sha-e2e-v2',
      '--project',
      'proj-eng-v2',
      '--dry-run',
      tmpMapDir,
    ]);
    const cliJson = JSON.parse(cliOut.stdout.trim());
    if (
      cliJson.count !== 1 ||
      !cliJson.maps[0].r2Key.includes('sourcemaps/proj-eng-v2/sha-e2e-v2/')
    ) {
      throw new Error(`Unexpected sourcemaps upload CLI output: ${cliOut.stdout}`);
    }

    console.log(
      `[PASS] Wave 2 Engine V2 Chromium E2E verified (open shadow DOM + GraphQL ProtocolError, cross-origin iframe A11y + frameLocator, SSRF iframe gap, Cart checkpoint flow bug catch + checkout payment guard, 0% font/animation visual diff, sourcemaps CLI)`
    );
  } finally {
    fs.rmSync(tmpMapDir, { recursive: true, force: true });
    iframeServer.close();
    appServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
