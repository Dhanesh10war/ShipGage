import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { createPostgresBroker } from '../worker/broker/postgresBroker.mjs';
import { createControlServer } from '../worker/control/server.mjs';
import {
  REPO_ROOT,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  getFreePort,
  startEphemeralPostgres,
} from './lib/testInfra.mjs';

/**
 * @param {string} rawBody
 * @param {string} secret
 */
function signGitHubBody(rawBody, secret) {
  const sig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${sig}`;
}

async function main() {
  process.env.VITE_FF_DEPLOYMENTS = 'true';
  const engineUrl = new URL('../dist-worker/engine.mjs', import.meta.url).href;
  const engine = await import(engineUrl);

  const pgCluster = await startEphemeralPostgres();
  const broker = createPostgresBroker({ connectionString: pgCluster.connectionString });
  const webhookSecret = 'e2e-deploy-secret';

  const { server: controlServer } = createControlServer({
    engine,
    broker,
    pool: pgCluster.pool,
    env: {
      NODE_ENV: 'production',
      QAFORGE_FF_DEPLOYMENTS: 'true',
      QAFORGE_FF_DISTRIBUTED: 'true',
      QAFORGE_ALLOW_PRIVATE_TARGETS: 'false',
      QAFORGE_GITHUB_WEBHOOK_SECRET: webhookSecret,
      QAFORGE_DEFAULT_ORG_ID: TEST_ORG_ID,
      QAFORGE_DEFAULT_PROJECT_ID: TEST_PROJECT_ID,
      QAFORGE_WORKER_SECRET: 'e2e-w5-secret',
    },
  });

  const controlPort = await getFreePort();
  await new Promise((resolve) =>
    controlServer.listen(controlPort, '127.0.0.1', () => resolve(undefined))
  );
  const controlOrigin = `http://127.0.0.1:${controlPort}`;

  const vitePort = await getFreePort();
  const viteServer = await createViteServer({
    root: REPO_ROOT,
    server: { host: '127.0.0.1', port: vitePort, strictPort: true },
    logLevel: 'silent',
  });
  await viteServer.listen();
  const viteOrigin = `http://127.0.0.1:${vitePort}`;

  const execPath = engine.resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    // 1. Test duplicate deployment_status webhook delivery produces exactly 1 job
    const deployPayload = JSON.stringify({
      org_id: TEST_ORG_ID,
      project_id: TEST_PROJECT_ID,
      repository: { full_name: 'acme/web' },
      deployment: {
        id: 7001,
        sha: 'cafebabe999',
        environment: 'production',
        production_environment: true,
        ref: 'main',
      },
      deployment_status: {
        state: 'success',
        environment_url: 'https://example.com/preview',
      },
    });
    const sig = signGitHubBody(deployPayload, webhookSecret);

    const res1 = await fetch(`${controlOrigin}/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'deployment_status',
        'X-GitHub-Delivery': 'e2e-deliv-5001',
        'X-Hub-Signature-256': sig,
      },
      body: deployPayload,
    });
    assert.equal(res1.status, 202);
    const body1 = await res1.json();
    assert.equal(body1.queued, true);
    assert.equal(body1.environment, 'production');

    // Duplicate delivery returns 200 no-op
    const res2 = await fetch(`${controlOrigin}/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'deployment_status',
        'X-GitHub-Delivery': 'e2e-deliv-5001',
        'X-Hub-Signature-256': sig,
      },
      body: deployPayload,
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.duplicate, true);
    assert.equal(body2.noop, true);

    const dbCount = await pgCluster.pool.query(
      `SELECT count(*)::int AS cnt FROM audit_jobs WHERE idempotency_key = 'acme/web:cafebabe999:production'`
    );
    assert.equal(dbCount.rows[0].cnt, 1, 'Duplicate webhook must enqueue exactly one job');

    // 2. Reject private IP environment_url with security event
    const ssrfPayload = JSON.stringify({
      org_id: TEST_ORG_ID,
      project_id: TEST_PROJECT_ID,
      repository: { full_name: 'acme/web' },
      deployment: { id: 7002, sha: 'ssrf999', environment: 'preview', ref: 'feat/x' },
      deployment_status: { state: 'success', environment_url: 'http://169.254.169.254/latest' },
    });
    const ssrfRes = await fetch(`${controlOrigin}/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'deployment_status',
        'X-GitHub-Delivery': 'e2e-deliv-ssrf',
        'X-Hub-Signature-256': signGitHubBody(ssrfPayload, webhookSecret),
      },
      body: ssrfPayload,
    });
    assert.equal(ssrfRes.status, 400);
    const ssrfBody = await ssrfRes.json();
    assert.equal(ssrfBody.securityEvent?.type, 'deployment_url_ssrf_blocked');

    // 3. Verify /onboarding Connect CI flow at 390px and 1366px zero overflow
    for (const vp of [
      { width: 390, height: 844, label: 'mobile-390' },
      { width: 1366, height: 768, label: 'desktop-1366' },
    ]) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await page.goto(`${viteOrigin}/onboarding`, { waitUntil: 'domcontentloaded' });
      await page.click('button:has-text("Continue")');
      await page.click('button:has-text("Continue")');
      await page.waitForSelector('h1:has-text("Connect CI")');
      const preText = await page.innerText('pre');
      assert.ok(preText.includes('deployment_status:'));
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      assert.equal(overflow, false, `Horizontal overflow on Connect CI (${vp.label})`);
      await page.close();
    }

    console.log(
      '[E2E] verify-deployments-e2e PASSED (1-job deduplication, SSRF blocked event, /onboarding Connect CI 390px + 1366px 0 overflow)'
    );
  } finally {
    await browser.close();
    await viteServer.close();
    await new Promise((resolve) => controlServer.close(() => resolve(undefined)));
    await broker.close();
    await pgCluster.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
