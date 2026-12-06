import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createWorkerServer } from '../worker/server.mjs';

async function main() {
  const tmpArtifacts = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-worker-e2e-'));
  const targetServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/api/pay') {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'GATEWAY_DOWN' }));
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html>
<html lang="en"><head><title>Worker Target App</title></head>
<body>
  <button type="button" onclick="fetch('/api/pay', { method: 'POST' })">Complete Order</button>
</body></html>`);
  });

  await new Promise((resolve) => targetServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  const targetAddr = targetServer.address();
  const targetPort = typeof targetAddr === 'object' && targetAddr ? targetAddr.port : 0;

  const webhookSecret = 'whsec-verify-e2e';
  const workerServer = await createWorkerServer({
    artifactDir: tmpArtifacts,
    env: {
      ...process.env,
      QAFORGE_WORKER_SECRET: 'worker-e2e-secret',
      QAFORGE_GITHUB_WEBHOOK_SECRET: webhookSecret,
    },
  });

  await new Promise((resolve) => workerServer.listen(0, '127.0.0.1', () => resolve(undefined)));
  const workerAddr = workerServer.address();
  const workerPort = typeof workerAddr === 'object' && workerAddr ? workerAddr.port : 0;
  const workerBase = `http://127.0.0.1:${workerPort}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${workerBase}/health`);
    if (healthRes.status !== 200) throw new Error(`Worker /health failed: ${healthRes.status}`);

    // 2. Real Chromium POST /audit + WebM replay video artifact check
    const auditRes = await fetch(`${workerBase}/audit`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-e2e-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        project: {
          id: 'proj-worker-e2e',
          name: 'Worker E2E Checkout',
          baseUrl: `http://127.0.0.1:${targetPort}/`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        options: { maxPages: 2, maxActionsPerPage: 3 },
      }),
    });
    if (auditRes.status !== 200) {
      throw new Error(`POST /audit returned HTTP ${auditRes.status}: ${await auditRes.text()}`);
    }
    const run = await auditRes.json();
    if (run.status !== 'FAILED' || run.defectsCount < 1) {
      throw new Error(`Expected worker audit to catch defect, got status=${run.status}`);
    }
    if (!run.replayVideoUrl || !run.replayVideoUrl.includes('/artifacts/')) {
      throw new Error(`Expected hosted WebM replayVideoUrl artifact, got ${run.replayVideoUrl}`);
    }

    const videoFetch = await fetch(run.replayVideoUrl);
    if (videoFetch.status !== 200 || videoFetch.headers.get('content-type') !== 'video/webm') {
      throw new Error(`Expected WebM artifact download 200 video/webm, got ${videoFetch.status}`);
    }
    const videoBuf = await videoFetch.arrayBuffer();
    if (videoBuf.byteLength < 100) {
      throw new Error(`Expected non-empty WebM recording, got ${videoBuf.byteLength} bytes`);
    }

    // 3. HMAC-SHA256 verified GitHub PR webhook trigger
    const webhookBody = JSON.stringify({
      action: 'opened',
      repository: { full_name: 'acme/checkout' },
      pull_request: {
        number: 12,
        body: `Staging preview ready at http://127.0.0.1:${targetPort}/`,
      },
    });
    const sig =
      'sha256=' + crypto.createHmac('sha256', webhookSecret).update(webhookBody).digest('hex');
    const hookRes = await fetch(`${workerBase}/webhooks/github`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'pull_request',
        'X-Hub-Signature-256': sig,
      },
      body: webhookBody,
    });
    if (hookRes.status !== 200) {
      throw new Error(`GitHub webhook trigger failed: HTTP ${hookRes.status}`);
    }
    const hookRun = await hookRes.json();
    if (hookRun.triggerType !== 'CI_PULL_REQUEST' || hookRun.defectsCount < 1) {
      throw new Error(
        'Expected GitHub webhook trigger to run CI_PULL_REQUEST audit and catch defect'
      );
    }

    // 4. Streaming /audit/stream NDJSON logs & SSRF webhook guard
    const streamRes = await fetch(`${workerBase}/audit/stream`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-e2e-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        project: {
          id: 'proj-stream-e2e',
          name: 'Stream Checkout',
          baseUrl: `http://127.0.0.1:${targetPort}/`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        options: { maxPages: 1, maxActionsPerPage: 2, recordVideo: false },
      }),
    });
    const ndjsonText = await streamRes.text();
    if (!ndjsonText.includes('"type":"log"') || !ndjsonText.includes('"type":"result"')) {
      throw new Error(`Expected NDJSON stream events from /audit/stream, got: ${ndjsonText}`);
    }

    const ssrfRes = await fetch(`${workerBase}/slack-notify`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-e2e-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        webhookUrl: 'http://169.254.169.254/latest/meta-data',
        payload: { text: 'test' },
      }),
    });
    if (ssrfRes.status !== 400) {
      throw new Error(
        `Expected /slack-notify SSRF guard to return HTTP 400, got ${ssrfRes.status}`
      );
    }

    console.log(
      `[PASS] Standalone Worker E2E verified (/health, /audit -> ${run.defectsCount} defect(s) + ${(videoBuf.byteLength / 1024).toFixed(1)}KB WebM artifact, /audit/stream NDJSON, SSRF guard, /webhooks/github CI_PULL_REQUEST trigger)`
    );
  } finally {
    workerServer.close();
    targetServer.close();
    fs.rmSync(tmpArtifacts, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
