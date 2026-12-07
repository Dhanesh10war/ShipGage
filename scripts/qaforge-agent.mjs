#!/usr/bin/env node
/**
 * QAForge Enterprise VPC & CI Agent CLI (`qaforge-agent`)
 *
 * Runs autonomous QAForge Chromium audits directly inside private corporate networks,
 * GitHub Actions, or self-hosted Kubernetes runners, exporting synthesized `.spec.ts` files
 * and JUnit XML reports with fail-on-defect exit gating.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

/** @param {string[]} argv */
function parseCliArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      parsed[key] = next;
      i += 1;
    } else {
      parsed[key] = true;
    }
  }
  return parsed;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const targetUrl = typeof args.url === 'string' ? args.url.trim() : '';
  if (!targetUrl) {
    console.error(
      'Usage: qaforge-agent --url https://staging.internal [--out-dir ./qaforge-specs] [--junit ./qaforge-junit.xml] [--max-pages 10] [--fail-on-defect]'
    );
    process.exit(2);
  }

  const enginePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!fs.existsSync(enginePath)) {
    throw new Error('Missing dist-worker/engine.mjs. Run "npm run build:worker" first.');
  }
  const engine = await import(enginePath);

  const parsedUrl = new URL(targetUrl);
  const project = {
    id: `agent-${Date.now()}`,
    name: typeof args.name === 'string' ? args.name : parsedUrl.hostname,
    baseUrl: parsedUrl.toString(),
    allowedDomains: [parsedUrl.hostname],
    destructiveActionsBlocked: args['allow-destructive'] !== true,
    createdAt: new Date().toISOString(),
  };

  const run = await engine.runPlaywrightAudit(project, {
    triggerType: 'CI_PULL_REQUEST',
    maxPages: typeof args['max-pages'] === 'string' ? Number(args['max-pages']) : 10,
    allowPrivateTargets: true,
    recordVideo: args.video === true,
    geminiApiKey: process.env.GEMINI_API_KEY,
    onLog: (/** @type {string} */ line) => {
      if (args.verbose) console.log(line);
    },
  });

  if (typeof args['out-dir'] === 'string' && run.scripts?.length > 0) {
    const outDir = path.resolve(args['out-dir']);
    fs.mkdirSync(outDir, { recursive: true });
    for (const script of run.scripts) {
      fs.writeFileSync(path.join(outDir, script.fileName), script.codeContent, 'utf8');
    }
  }

  if (typeof args.junit === 'string') {
    const junitPath = path.resolve(args.junit);
    fs.mkdirSync(path.dirname(junitPath), { recursive: true });
    fs.writeFileSync(junitPath, engine.formatRunAsJunitXml(run), 'utf8');
  }

  console.log(
    JSON.stringify({
      runId: run.id,
      status: run.status,
      targetUrl: run.targetUrl,
      pagesCrawled: run.pagesCrawledCount,
      defectsCount: run.defectsCount,
      intermittentWarnings: run.intermittentWarningsCount,
      scriptsGenerated: run.scripts?.length ?? 0,
      durationMs: run.durationMs,
    })
  );

  if (args['fail-on-defect'] && run.defectsCount > 0) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[qaforge-agent error]', err);
    process.exit(1);
  });
}
