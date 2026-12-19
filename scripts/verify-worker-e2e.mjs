import crypto from 'node:crypto';
import http from 'node:http';
import { createWorkerServer } from '../worker/server.mjs';
import {
  startEphemeralPostgres,
  startMockR2Server,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from './lib/testInfra.mjs';

async function main() {
  const pgCluster = await startEphemeralPostgres();
  const mockR2 = await startMockR2Server();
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
    env: {
      ...process.env,
      ...mockR2.envVars,
      DATABASE_URL: pgCluster.connectionString,
      QAFORGE_ROLE: 'all',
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
    if (!run.replayVideoUrl || !run.replayVideoUrl.startsWith(mockR2.endpointUrl)) {
      throw new Error(`Expected hosted R2 WebM replayVideoUrl artifact, got ${run.replayVideoUrl}`);
    }

    const videoFetch = await fetch(run.replayVideoUrl);
    if (videoFetch.status !== 200 || videoFetch.headers.get('content-type') !== 'video/webm') {
      throw new Error(`Expected WebM artifact download 200 video/webm, got ${videoFetch.status}`);
    }
    const videoBuf = await videoFetch.arrayBuffer();
    if (videoBuf.byteLength < 100) {
      throw new Error(`Expected non-empty WebM recording, got ${videoBuf.byteLength} bytes`);
    }
    if (!run.traceUrl || !run.traceUrl.startsWith(mockR2.endpointUrl)) {
      throw new Error(`Expected hosted R2 Playwright traceUrl artifact, got ${run.traceUrl}`);
    }
    const traceFetch = await fetch(run.traceUrl);
    if (traceFetch.status !== 200 || traceFetch.headers.get('content-type') !== 'application/zip') {
      throw new Error(`Expected trace.zip download 200 application/zip, got ${traceFetch.status}`);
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

    // 5. Async queued job lifecycle: POST /jobs -> GET /jobs/:id/stream -> GET /jobs/:id
    const jobRes = await fetch(`${workerBase}/jobs`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-e2e-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orgId: TEST_ORG_ID,
        project: {
          id: TEST_PROJECT_ID,
          orgId: TEST_ORG_ID,
          name: 'Async Job Checkout',
          baseUrl: `http://127.0.0.1:${targetPort}/`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        options: { maxPages: 1, maxActionsPerPage: 2, recordVideo: false },
      }),
    });
    if (jobRes.status !== 202) {
      throw new Error(`Expected POST /jobs to return HTTP 202, got ${jobRes.status}`);
    }
    const { jobId } = await jobRes.json();
    const jobStreamRes = await fetch(`${workerBase}/jobs/${encodeURIComponent(jobId)}/stream`, {
      headers: { Authorization: 'Bearer worker-e2e-secret' },
    });
    const jobStreamNdjson = await jobStreamRes.text();
    if (!jobStreamNdjson.includes('"type":"result"')) {
      throw new Error(`Expected job stream result event, got: ${jobStreamNdjson}`);
    }
    const jobStatusRes = await fetch(`${workerBase}/jobs/${encodeURIComponent(jobId)}`, {
      headers: { Authorization: 'Bearer worker-e2e-secret' },
    });
    const jobSnapshot = await jobStatusRes.json();
    if (jobSnapshot.status !== 'succeeded' || !jobSnapshot.run) {
      throw new Error(`Expected succeeded job snapshot, got status=${jobSnapshot.status}`);
    }

    // 6. Fast targeted single-defect re-verify: POST /replay-defect
    const replayRes = await fetch(`${workerBase}/replay-defect`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-e2e-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        project: {
          id: 'proj-worker-e2e',
          name: 'E2E Broken Checkout',
          baseUrl: `http://127.0.0.1:${targetPort}/`,
          allowedDomains: ['127.0.0.1'],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
        defect: run.defects[0],
      }),
    });
    if (replayRes.status !== 200) {
      throw new Error(`Expected POST /replay-defect 200, got ${replayRes.status}`);
    }
    const replayJson = await replayRes.json();
    if (!replayJson.reproduced) {
      throw new Error(
        `Expected /replay-defect to reproduce broken checkout defect, got ${JSON.stringify(replayJson)}`
      );
    }

    // 7. Production readiness: /readyz, /billing/plans, and crawl-target SSRF metadata block
    const readyRes = await fetch(`${workerBase}/readyz`).then((r) => r.json());
    if (!readyRes.ready) {
      throw new Error(`Expected /readyz { ready: true }, got ${JSON.stringify(readyRes)}`);
    }
    const metricsText = await fetch(`${workerBase}/metrics`).then((r) => r.text());
    if (!metricsText.includes('qaforge_audits_total')) {
      throw new Error(`Expected Prometheus /metrics output, got: ${metricsText}`);
    }
    const plansRes = await fetch(`${workerBase}/billing/plans`, {
      headers: { Authorization: 'Bearer worker-e2e-secret' },
    }).then((r) => r.json());
    if (!plansRes.plans?.growth || !plansRes.plans?.enterprise) {
      throw new Error(`Expected billing plan catalog, got ${JSON.stringify(plansRes)}`);
    }
    const crawlSsrfRes = await fetch(`${workerBase}/audit`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer worker-e2e-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        project: {
          id: 'proj-ssrf',
          name: 'Metadata Attack',
          baseUrl: 'http://169.254.169.254/latest/meta-data',
          allowedDomains: [],
          destructiveActionsBlocked: true,
          createdAt: new Date().toISOString(),
        },
      }),
    });
    if (crawlSsrfRes.status !== 400) {
      throw new Error(
        `Expected /audit crawl SSRF guard to return HTTP 400, got ${crawlSsrfRes.status}`
      );
    }

    console.log(
      `[PASS] Standalone Worker E2E verified (/health, /readyz, /audit -> ${run.defectsCount} defect(s) + ${(videoBuf.byteLength / 1024).toFixed(1)}KB WebM artifact, /audit/stream NDJSON, POST /jobs -> stream, POST /replay-defect, /billing/plans, SSRF webhook + crawl guards, /webhooks/github CI_PULL_REQUEST trigger)`
    );
  } finally {
    workerServer.close();
    targetServer.close();
    await mockR2.stop();
    await pgCluster.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
