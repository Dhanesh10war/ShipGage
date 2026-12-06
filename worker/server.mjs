import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractPullRequestAuditTarget,
  formatPullRequestCommentMarkdown,
  postPullRequestVerdictComment,
  verifyGitHubWebhookSignature,
} from './githubWebhook.mjs';
import { createWorkerJobQueue } from './jobQueue.mjs';
import {
  checkRateLimitBucket,
  isAuthorizedWorkerRequest,
  resolveWorkerSecretFromEnv,
} from './kmsVault.mjs';
import { runScheduledAudits } from './scheduler.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

async function loadWorkerEngine() {
  const bundlePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!fs.existsSync(bundlePath)) {
    throw new Error(
      `Compiled worker engine not found at ${bundlePath}. Run "npm run build:worker" first.`
    );
  }
  return import(bundlePath);
}

/**
 * @param {http.IncomingMessage} req
 * @param {number} [limitBytes]
 * @returns {Promise<Buffer>}
 */
function readRawBody(req, limitBytes = 10_000_000) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (/** @type {Buffer | string} */ chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > limitBytes) {
        reject(new Error('Request payload exceeds 10MB limit.'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} data
 */
function sendJson(res, statusCode, data) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

/**
 * @param {any} run
 * @param {string} artifactDir
 * @param {string} baseOrigin
 */
function persistLocalArtifacts(run, artifactDir, baseOrigin) {
  if (!artifactDir) return run;
  const runDir = path.join(artifactDir, run.id);
  fs.mkdirSync(runDir, { recursive: true });
  const artifactUrls = [...(run.artifactUrls || [])];
  let replayVideoUrl = run.replayVideoUrl;

  if (replayVideoUrl && replayVideoUrl.startsWith('data:video/')) {
    const b64 = replayVideoUrl.split(',')[1];
    if (b64) {
      fs.writeFileSync(path.join(runDir, 'replay.webm'), Buffer.from(b64, 'base64'));
      replayVideoUrl = `${baseOrigin}/artifacts/${encodeURIComponent(run.id)}/replay.webm`;
      artifactUrls.push(replayVideoUrl);
    }
  }

  const nextDefects = (run.defects || []).map((/** @type {any} */ defect) => {
    if (defect.screenshotUrl && defect.screenshotUrl.startsWith('data:image/png;base64,')) {
      const b64 = defect.screenshotUrl.split(',')[1];
      if (b64) {
        const fileName = `${defect.id}.png`;
        fs.writeFileSync(path.join(runDir, fileName), Buffer.from(b64, 'base64'));
        const url = `${baseOrigin}/artifacts/${encodeURIComponent(run.id)}/${encodeURIComponent(fileName)}`;
        artifactUrls.push(url);
        return { ...defect, screenshotUrl: url };
      }
    }
    return defect;
  });

  return { ...run, replayVideoUrl, defects: nextDefects, artifactUrls };
}

/**
 * @param {{
 *   engine?: any;
 *   env?: Record<string, string | undefined>;
 *   artifactDir?: string;
 * }} [options]
 */
export async function createWorkerServer(options = {}) {
  const engine = options.engine || (await loadWorkerEngine());
  const env = options.env || process.env;
  const artifactDir =
    options.artifactDir ??
    env.QAFORGE_ARTIFACT_DIR ??
    path.join(projectRoot, 'test-results', 'worker-artifacts');

  const allowedCorsOrigin = env.QAFORGE_ALLOWED_ORIGIN?.trim() || '*';
  const maxConcurrentAudits = Math.max(1, Number(env.QAFORGE_MAX_CONCURRENCY || 2));
  const monthlyRunLimit = Math.max(0, Number(env.QAFORGE_MONTHLY_RUN_LIMIT || 0));
  const rateBuckets = new Map();
  let activeAudits = 0;

  /**
   * @param {any} run
   * @param {string} hostOrigin
   */
  const persistArtifacts = async (run, hostOrigin) => {
    const r2Config = engine.buildR2ConfigFromEnv(env);
    if (r2Config) {
      const uploaded = await engine.uploadRunArtifactsToR2({ run, config: r2Config });
      return uploaded.run;
    }
    return persistLocalArtifacts(run, artifactDir, hostOrigin);
  };

  const jobQueue = createWorkerJobQueue({
    maxConcurrent: maxConcurrentAudits,
    monthlyRunLimit,
    executeJobFn: async ({ project, options: jobOpts, onLog }) => {
      const workerSecret = resolveWorkerSecretFromEnv(env, jobOpts.workerSecret);
      const run = await engine.runPlaywrightAudit(project, {
        ...jobOpts,
        workerSecret,
        geminiApiKey: env.GEMINI_API_KEY,
        onLog,
      });
      return persistArtifacts(run, jobOpts.hostOrigin || 'http://127.0.0.1');
    },
  });

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', allowedCorsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-QAForge-Secret, X-Hub-Signature-256, X-GitHub-Event'
    );

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const origin = `${reqUrl.protocol}//${reqUrl.host}`;
    const clientIp = String(req.socket?.remoteAddress || 'unknown');

    try {
      if (req.method === 'GET' && reqUrl.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'qaforge-worker',
          version: '1.0.0',
          activeAudits,
          maxConcurrentAudits,
          queueStats: jobQueue.getStats(),
          r2Configured: Boolean(engine.buildR2ConfigFromEnv(env)),
          geminiVisionConfigured: Boolean(env.GEMINI_API_KEY),
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname.startsWith('/artifacts/')) {
        const parts = reqUrl.pathname
          .replace(/^\/artifacts\//, '')
          .split('/')
          .filter(Boolean);
        if (parts.length !== 2) {
          sendJson(res, 404, { error: 'Artifact not found' });
          return;
        }
        const safeRunId = path.basename(decodeURIComponent(parts[0]));
        const safeFile = path.basename(decodeURIComponent(parts[1]));
        const filePath = path.join(artifactDir, safeRunId, safeFile);
        if (!fs.existsSync(filePath)) {
          sendJson(res, 404, { error: 'Artifact not found' });
          return;
        }
        res.statusCode = 200;
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader(
          'Content-Type',
          safeFile.endsWith('.webm')
            ? 'video/webm'
            : safeFile.endsWith('.png')
              ? 'image/png'
              : 'application/octet-stream'
        );
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      const rateStatus = checkRateLimitBucket(rateBuckets, clientIp, {
        limit: Number(env.QAFORGE_RATE_LIMIT_PER_MIN || 30),
        windowMs: 60_000,
      });
      if (!rateStatus.allowed) {
        res.setHeader('Retry-After', String(rateStatus.retryAfterSec));
        sendJson(res, 429, {
          error: `Rate limit exceeded. Retry in ${rateStatus.retryAfterSec}s.`,
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/webhooks/github') {
        const rawBody = await readRawBody(req);
        const signature = req.headers['x-hub-signature-256'];
        if (!verifyGitHubWebhookSignature(rawBody, signature, env.QAFORGE_GITHUB_WEBHOOK_SECRET)) {
          sendJson(res, 401, { error: 'Invalid GitHub webhook signature' });
          return;
        }
        const eventName = String(req.headers['x-github-event'] || 'pull_request');
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        const target = extractPullRequestAuditTarget(eventName, payload);
        if (!target) {
          sendJson(res, 202, { accepted: false, reason: 'No preview URL or actionable PR event' });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        activeAudits += 1;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env);
          let run = await engine.runPlaywrightAudit(target.project, {
            triggerType: target.triggerType,
            workerSecret,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          run = await persistArtifacts(run, origin);

          let prCommentPosted = false;
          if (target.repoFullName && target.prNumber && env.GITHUB_TOKEN) {
            const commentBody = formatPullRequestCommentMarkdown({
              run,
              targetUrl: target.project.baseUrl,
            });
            const commentRes = await postPullRequestVerdictComment({
              repo: target.repoFullName,
              prNumber: target.prNumber,
              token: env.GITHUB_TOKEN,
              body: commentBody,
            });
            prCommentPosted = commentRes.posted;
          }

          sendJson(res, 200, { ...run, prCommentPosted });
        } finally {
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (!isAuthorizedWorkerRequest(req.headers, env)) {
        sendJson(res, 401, { error: 'Unauthorized worker request' });
        return;
      }

      // Async Durable-Style Job Queue routes (/jobs, /jobs/:id, /jobs/:id/stream)
      if (req.method === 'POST' && reqUrl.pathname === '/jobs') {
        const rawBody = await readRawBody(req);
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!payload.project || !payload.project.baseUrl) {
          sendJson(res, 400, { error: 'Missing project.baseUrl' });
          return;
        }
        const enqueued = jobQueue.enqueue({
          project: payload.project,
          options: {
            ...(payload.options || {}),
            workerSecret: payload.workerSecret,
            hostOrigin: origin,
          },
        });
        if (!enqueued.accepted) {
          sendJson(res, 429, { error: enqueued.reason });
          return;
        }
        sendJson(res, 202, {
          jobId: enqueued.jobId,
          status: enqueued.status,
          pollUrl: `${origin}/jobs/${enqueued.jobId}`,
          streamUrl: `${origin}/jobs/${enqueued.jobId}/stream`,
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname.startsWith('/jobs/')) {
        const subPath = reqUrl.pathname.replace(/^\/jobs\//, '');
        if (subPath.endsWith('/stream')) {
          const jobId = decodeURIComponent(subPath.replace(/\/stream$/, ''));
          const job = jobQueue.getJob(jobId);
          if (!job) {
            sendJson(res, 404, { error: 'Job not found' });
            return;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');

          const unsubscribe = jobQueue.subscribe(jobId, (evt) => {
            if (!res.writableEnded) {
              res.write(`${JSON.stringify(evt)}\n`);
            }
            if ((evt.type === 'result' || evt.type === 'error') && !res.writableEnded) {
              res.end();
            }
          });
          req.on('close', () => unsubscribe?.());
          return;
        }

        const jobId = decodeURIComponent(subPath);
        const job = jobQueue.getJob(jobId);
        if (!job) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        sendJson(res, 200, job);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/audit') {
        const rawBody = await readRawBody(req);
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!payload.project || !payload.project.baseUrl) {
          sendJson(res, 400, { error: 'Missing project.baseUrl' });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        activeAudits += 1;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env, payload.workerSecret);
          let run = await engine.runPlaywrightAudit(payload.project, {
            ...(payload.options || {}),
            workerSecret,
            geminiApiKey: env.GEMINI_API_KEY,
          });
          run = await persistArtifacts(run, origin);
          sendJson(res, 200, run);
        } finally {
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/audit/stream') {
        const rawBody = await readRawBody(req);
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!payload.project || !payload.project.baseUrl) {
          sendJson(res, 400, { error: 'Missing project.baseUrl' });
          return;
        }
        if (activeAudits >= maxConcurrentAudits) {
          sendJson(res, 429, { error: 'Worker concurrency capacity reached; retry shortly.' });
          return;
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');

        activeAudits += 1;
        try {
          const workerSecret = resolveWorkerSecretFromEnv(env, payload.workerSecret);
          let run = await engine.runPlaywrightAudit(payload.project, {
            ...(payload.options || {}),
            workerSecret,
            geminiApiKey: env.GEMINI_API_KEY,
            onLog: (/** @type {string} */ line) => {
              if (!res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'log', line })}\n`);
              }
            },
          });
          run = await persistArtifacts(run, origin);
          if (!res.writableEnded) {
            res.write(`${JSON.stringify({ type: 'result', run })}\n`);
            res.end();
          }
        } catch (streamErr) {
          if (!res.writableEnded) {
            res.write(
              `${JSON.stringify({ type: 'error', error: streamErr instanceof Error ? streamErr.message : String(streamErr) })}\n`
            );
            res.end();
          }
        } finally {
          activeAudits = Math.max(0, activeAudits - 1);
        }
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/replay-defect') {
        const rawBody = await readRawBody(req);
        const { project, defect, workerSecret } = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!project?.baseUrl || !defect) {
          sendJson(res, 400, { error: 'Missing project or defect payload' });
          return;
        }
        const effectiveSecret = resolveWorkerSecretFromEnv(env, workerSecret);
        const replayRes = await engine.replaySingleDefect(project, defect, {
          workerSecret: effectiveSecret,
        });
        sendJson(res, 200, replayRes);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/verify-spec') {
        const rawBody = await readRawBody(req);
        const { fileName, codeContent } = JSON.parse(rawBody.toString('utf8') || '{}');
        if (!codeContent || typeof codeContent !== 'string') {
          sendJson(res, 400, { error: 'Missing codeContent' });
          return;
        }
        const verification = await engine.verifyPlaywrightSpecCode({
          fileName: fileName || 'qaforge-verify.spec.ts',
          codeContent,
          projectRoot,
        });
        sendJson(res, 200, verification);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/slack-notify') {
        const rawBody = await readRawBody(req);
        const { webhookUrl, payload } = JSON.parse(rawBody.toString('utf8') || '{}');
        const check = engine.validateExternalWebhookUrl(String(webhookUrl || ''));
        if (!check.valid) {
          sendJson(res, 400, { error: check.reason });
          return;
        }
        const upstream = await fetch(check.url.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
        });
        sendJson(res, upstream.ok ? 200 : upstream.status, {
          ok: upstream.ok,
          status: upstream.status,
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/github-issue') {
        const rawBody = await readRawBody(req);
        const { repo, title, body, labels, token } = JSON.parse(rawBody.toString('utf8') || '{}');
        const effectiveToken = (token || env.GITHUB_TOKEN || '').trim();
        if (!engine.isValidGitHubRepoSlug(repo)) {
          sendJson(res, 400, { error: 'Invalid GitHub repo slug (expected owner/repo)' });
          return;
        }
        if (!effectiveToken) {
          sendJson(res, 400, {
            error: 'Missing GitHub token (pass token or configure GITHUB_TOKEN on worker)',
          });
          return;
        }
        const ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${effectiveToken}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ title, body, labels: labels || ['qaforge', 'bug'] }),
        });
        const ghText = await ghRes.text();
        res.statusCode = ghRes.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(ghText);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/cron/nightly') {
        const rawBody = await readRawBody(req);
        const { projects = [] } = JSON.parse(rawBody.toString('utf8') || '{}');
        const workerSecret = resolveWorkerSecretFromEnv(env);
        const summary = await runScheduledAudits({
          projects,
          runAuditFn: (/** @type {any} */ proj, /** @type {{ triggerType: string }} */ opts) =>
            engine.runPlaywrightAudit(proj, {
              ...opts,
              workerSecret,
              geminiApiKey: env.GEMINI_API_KEY,
            }),
          persistArtifactsFn: (/** @type {any} */ run) => persistArtifacts(run, origin),
          notifySlackFn: ({ webhookUrl, defect, project }) =>
            engine.dispatchSlackAlert({ webhookUrl, defect, project }),
        });
        sendJson(res, 200, summary);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  createWorkerServer()
    .then((server) => {
      server.listen(port, host, () => {
        console.log(`QAForge Worker listening on http://${host}:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start QAForge Worker:', err);
      process.exit(1);
    });
}
