import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { verifyUnifiedDiffInScratchSandbox } from '../worker/executor/scratch.mjs';

async function main() {
  const engineModuleUrl = new URL('../dist-worker/engine.mjs', import.meta.url).href;
  const { resolveChromiumExecutable, synthesizeFixPatch } = await import(engineModuleUrl);

  let htmlSource = [
    '<!doctype html>',
    '<html lang="en">',
    '<head><title>QAForge Wave 3 Fixture</title></head>',
    '<body>',
    '  <main>',
    '    <img id="hero-logo" src="/hero-shield.png" />',
    '    <button id="icon-close" class="close-btn"></button>',
    '  </main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');

  const server = http.createServer((req, res) => {
    if (req.url === '/hero-shield.png') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"></svg>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(htmlSource);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral E2E server port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const execPath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    ...(execPath ? { executablePath: execPath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    // 1. Reproduce missing accessible name BEFORE patch
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const missingLabelBefore = await page.evaluate(() => {
      const btn = document.getElementById('icon-close');
      return !btn?.getAttribute('aria-label') && !(btn?.textContent || '').trim();
    });
    assert.equal(missingLabelBefore, true, 'Fixture button should initially lack accessible name');

    // 2. Synthesize fix patch via Wave 3 engine + verify git apply --check + apply in sandbox
    const synth = await synthesizeFixPatch({
      defect: {
        id: 'e2e-def-wave3',
        type: 'A11yViolation',
        severity: 'HIGH',
        errorMessage: 'Button missing accessible name',
        failingLocator: '#icon-close',
        pageUrl: baseUrl,
      },
      resolvedFrames: [{ file: 'src/index.html', line: 7, column: 5 }],
      sourceFiles: { 'src/index.html': htmlSource },
      verifyApplyCheck: (/** @type {any} */ files, /** @type {any} */ diff) =>
        verifyUnifiedDiffInScratchSandbox(files, diff),
      env: { QAFORGE_FF_FIX_PATCHES: 'true' },
    });

    assert.equal(synth.ok, true, synth.rejectedReason);
    assert.equal(synth.proposal?.templateId, 'missingAccessibleName');
    assert.equal(synth.proposal?.applyCheck, 'passed');

    const applied = await verifyUnifiedDiffInScratchSandbox(
      { 'src/index.html': htmlSource },
      synth.proposal.diff,
      { apply: true }
    );
    assert.equal(applied.ok, true);
    htmlSource = applied.appliedFiles?.['src/index.html'] || htmlSource;

    // 3. Re-verify patched fixture in Chromium — defect no longer reproduces
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    const labelAfter = await page.evaluate(() => {
      const btn = document.getElementById('icon-close');
      return btn?.getAttribute('aria-label') || '';
    });
    assert.ok(labelAfter.length > 0, 'Patched button must expose aria-label in live Chromium DOM');

    console.log(
      '[E2E] verify-fix-patches-e2e PASSED (synthesized -> git apply --check -> verified fixed)'
    );
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
