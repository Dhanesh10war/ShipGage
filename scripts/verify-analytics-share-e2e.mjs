import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { createControlServer } from '../worker/control/server.mjs';
import { createShareLinkRecord, revokeShareLinkRecord } from '../worker/shareLinks.mjs';
import {
  REPO_ROOT,
  TEST_PROJECT_ID,
  getFreePort,
  startEphemeralPostgres,
  startMockR2Server,
} from './lib/testInfra.mjs';

async function main() {
  process.env.VITE_FF_SHARE = 'true';
  process.env.VITE_FF_ANALYTICS = 'true';

  const engineModuleUrl = new URL('../dist-worker/engine.mjs', import.meta.url).href;
  const engine = await import(engineModuleUrl);

  const [pgCluster, mockR2] = await Promise.all([startEphemeralPostgres(), startMockR2Server()]);

  const controlEnv = {
    NODE_ENV: 'test',
    QAFORGE_FF_ANALYTICS: 'true',
    QAFORGE_FF_SHARE: 'true',
    QAFORGE_WORKER_SECRET: 'e2e-wave4-secret',
    R2_ACCOUNT_ID: 'test',
    R2_ACCESS_KEY_ID: 'test-key',
    R2_SECRET_ACCESS_KEY: 'test-secret',
    R2_BUCKET: 'qaforge-test',
    R2_ENDPOINT_URL: mockR2.endpointUrl,
  };

  const { server: controlServer } = createControlServer({
    engine,
    pool: pgCluster.pool,
    env: controlEnv,
  });

  const controlPort = await getFreePort();
  await new Promise((resolve) =>
    controlServer.listen(controlPort, '127.0.0.1', () => resolve(undefined))
  );
  const controlOrigin = `http://127.0.0.1:${controlPort}`;

  const execPath = engine.resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  // Produce a genuine minimal WebM recording via Chromium recordVideo so <video> plays real frames
  const videoTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-w4-vid-'));
  let webmBytes = new Uint8Array();
  const recContext = await browser.newContext({
    viewport: { width: 640, height: 360 },
    recordVideo: { dir: videoTmpDir, size: { width: 640, height: 360 } },
  });
  const recPage = await recContext.newPage();
  await recPage.setContent(
    '<body style="background:#0f172a;color:#fff;font-family:sans-serif"><h1>QAForge Replay</h1></body>'
  );
  await recPage.waitForTimeout(350);
  const videoHandle = recPage.video();
  await recContext.close();
  if (videoHandle) {
    const vidPath = await videoHandle.path();
    webmBytes = new Uint8Array(fs.readFileSync(vidPath));
  }
  fs.rmSync(videoTmpDir, { recursive: true, force: true });

  const r2Config = engine.buildR2ConfigFromEnv(controlEnv);
  await engine.uploadBytesToR2({
    config: r2Config,
    objectKey: 'runs/e2e-w4/replay.webm',
    body: webmBytes,
    contentType: 'video/webm',
  });

  const shareRecord = await createShareLinkRecord({
    pool: pgCluster.pool,
    r2Config,
    engine,
    projectId: TEST_PROJECT_ID,
    expiryPreset: '7d',
    shareBaseUrl: controlOrigin,
    artifactKeys: { videoKey: 'runs/e2e-w4/replay.webm' },
    defect: {
      id: '00000000-0000-4000-8000-000000000499',
      type: 'Network500',
      severity: 'CRITICAL',
      errorMessage: 'Checkout failed Bearer secret_e2e_tok',
      pageUrl: 'https://staging.example.com/checkout?token=e2e_secret',
      failingLocator: 'button#checkout-pay',
      rootCause: {
        category: 'Backend Server Failure (HTTP 500)',
        suspectedCause: 'Payment API timed out',
        suggestedFix: 'Retry with idempotency key',
        confidenceScore: 97,
      },
      reproductionSteps: [
        {
          stepIndex: 0,
          actionType: 'click',
          targetLocator: 'button#checkout-pay',
          targetLabel: 'Pay Now',
          urlBefore: 'https://staging.example.com/checkout',
          urlAfter: 'https://staging.example.com/checkout',
          domSummaryBefore: 'Ready',
          domSummaryAfter: 'HTTP 500 error',
          durationMs: 25,
          timestamp: '2026-12-08T00:00:00.000Z',
        },
      ],
    },
  });

  const vitePort = await getFreePort();
  const viteServer = await createViteServer({
    root: REPO_ROOT,
    server: {
      host: '127.0.0.1',
      port: vitePort,
      strictPort: true,
      proxy: {
        '/api': {
          target: controlOrigin,
          changeOrigin: true,
        },
      },
    },
    logLevel: 'silent',
  });
  await viteServer.listen();
  const viteOrigin = `http://127.0.0.1:${vitePort}`;

  try {
    for (const viewport of [
      { width: 390, height: 844, name: 'mobile-390' },
      { width: 1366, height: 768, name: 'desktop-1366' },
    ]) {
      const page = await browser.newPage({
        viewport: { width: viewport.width, height: viewport.height },
      });
      /** @type {string[]} */
      const consoleErrors = [];
      page.on('pageerror', (err) => consoleErrors.push(err.message));

      await page.goto(`${viteOrigin}/share/${shareRecord.token}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForSelector('text=Checkout failed');

      const noRobots = await page.getAttribute('meta[name="robots"]', 'content');
      const noReferrer = await page.getAttribute('meta[name="referrer"]', 'content');
      assert.equal(noRobots, 'noindex');
      assert.equal(noReferrer, 'no-referrer');

      const bodyText = await page.innerText('body');
      assert.equal(bodyText.includes('secret_e2e_tok'), false, 'Bearer secret must be scrubbed');
      assert.equal(bodyText.includes('[redacted]'), true);

      // Verify zero horizontal overflow
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      assert.equal(overflow, false, `Horizontal overflow detected on ${viewport.name}`);

      // Confirm WebM <video> decodes metadata and plays cleanly
      const videoReady = await page.evaluate(async () => {
        const video = /** @type {HTMLVideoElement | null} */ (document.querySelector('video'));
        if (!video) return false;
        video.muted = true;
        if (video.readyState < 1) {
          await new Promise((resolve) => {
            const t = setTimeout(() => resolve(undefined), 5000);
            video.addEventListener(
              'loadedmetadata',
              () => {
                clearTimeout(t);
                resolve(undefined);
              },
              { once: true }
            );
          });
        }
        try {
          await video.play();
        } catch {
          // Headless codecs vary on autoplay
        }
        return video.readyState >= 1;
      });
      assert.equal(videoReady, true, `WebM video failed to load metadata on ${viewport.name}`);

      assert.equal(consoleErrors.length, 0, `Unexpected page errors: ${consoleErrors.join('; ')}`);
      await page.close();
    }

    // Revoke link and confirm next visit renders 404 alert state
    await revokeShareLinkRecord(pgCluster.pool, {
      id: shareRecord.id,
      projectId: TEST_PROJECT_ID,
    });
    const revPage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await revPage.goto(`${viteOrigin}/share/${shareRecord.token}`, {
      waitUntil: 'domcontentloaded',
    });
    await revPage.waitForSelector('text=Share link not found');
    await revPage.close();

    console.log(
      '[E2E] verify-analytics-share-e2e PASSED (/share/:token 390px + 1366px 0 overflow, WebM video decoded, secrets scrubbed, revocation -> 404)'
    );
  } finally {
    await browser.close();
    await viteServer.close();
    await new Promise((resolve) => controlServer.close(() => resolve(undefined)));
    await Promise.all([pgCluster.stop(), mockR2.stop()]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
