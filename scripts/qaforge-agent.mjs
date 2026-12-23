#!/usr/bin/env node
/**
 * QAForge Enterprise VPC & CI Agent CLI (`qaforge-agent`)
 *
 * Runs autonomous QAForge Chromium audits directly inside private corporate networks,
 * GitHub Actions, or self-hosted Kubernetes runners, exporting synthesized `.spec.ts` files
 * and JUnit XML reports with fail-on-defect exit gating.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { formatCliError } from '../worker/mcp/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

/**
 * Recursively collects files matching `.map` inside `dir`.
 * @param {string} dir
 * @returns {string[]}
 */
function collectSourceMapFiles(dir) {
  /** @type {string[]} */
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceMapFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.map')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * CLI subcommand: `qaforge-agent sourcemaps upload --release <sha> [--project <id>] [--dry-run] <dir>`
 * Gzips `.map` files and uploads via SigV4 to R2 keyed by `(projectId, release, bundleSha)`.
 *
 * @param {string[]} argv
 */
async function handleSourcemapsCommand(argv) {
  const sub = argv[1];
  if (sub !== 'upload') {
    console.error(
      'Usage: shipgage sourcemaps upload --release <sha> [--project <id>] [--dry-run] <dir>'
    );
    process.exit(2);
  }
  const args = parseCliArgs(argv.slice(2), new Set(['dry-run', 'verbose']));
  const release = typeof args.values.release === 'string' ? args.values.release.trim() : '';
  const projectId =
    typeof args.values.project === 'string' ? args.values.project.trim() : 'default';
  const positionalDir = args.positional[0];
  if (!release || !positionalDir) {
    console.error('Missing --release <sha> or target directory for sourcemaps upload.');
    process.exit(2);
  }

  const enginePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!fs.existsSync(enginePath)) {
    throw new Error('Missing dist-worker/engine.mjs. Run "npm run build:worker" first.');
  }
  const engine = await import(enginePath);
  const r2Config = engine.buildR2ConfigFromEnv(process.env);
  const dryRun = args.values['dry-run'] === true;
  if (!r2Config && !dryRun) {
    throw new Error(
      'Missing R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET).'
    );
  }

  const targetDir = path.resolve(positionalDir);
  const mapFiles = collectSourceMapFiles(targetDir);
  /** @type {Array<{ file: string; r2Key: string; bundleSha: string; gzipBytes: number; uploaded: boolean }>} */
  const uploaded = [];

  for (const mapPath of mapFiles) {
    const jsPartnerPath = mapPath.replace(/\.map$/, '');
    const bundleBytes = fs.existsSync(jsPartnerPath)
      ? fs.readFileSync(jsPartnerPath)
      : fs.readFileSync(mapPath);
    const bundleSha = crypto.createHash('sha256').update(bundleBytes).digest('hex').slice(0, 16);
    const gz = zlib.gzipSync(fs.readFileSync(mapPath));
    const r2Key = `sourcemaps/${projectId}/${release}/${bundleSha}.map.gz`;

    if (r2Config && !dryRun) {
      await engine.uploadBytesToR2({
        config: r2Config,
        objectKey: r2Key,
        body: new Uint8Array(gz),
        contentType: 'application/gzip',
      });
    }
    uploaded.push({
      file: path.relative(targetDir, mapPath),
      r2Key,
      bundleSha,
      gzipBytes: gz.byteLength,
      uploaded: Boolean(r2Config && !dryRun),
    });
  }

  console.log(JSON.stringify({ release, projectId, count: uploaded.length, maps: uploaded }));
}

/**
 * @param {string[]} argv
 * @param {Set<string>} [booleanFlags]
 */
function parseCliArgs(
  argv,
  booleanFlags = new Set([
    'verbose',
    'video',
    'fail-on-defect',
    'fail-on-incomplete',
    'allow-destructive',
    'allow-private',
    'no-private',
    'dry-run',
    'help',
  ])
) {
  /** @type {Record<string, string | boolean>} */
  const values = {};
  /** @type {string[]} */
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (booleanFlags.has(key)) {
      values[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      values[key] = next;
      i += 1;
    } else {
      values[key] = true;
    }
  }
  return { values, positional };
}

/**
 * Starts the Model Context Protocol (MCP) JSON-RPC stdio server.
 * @param {string[]} argv
 */
async function handleMcpCommand(argv) {
  const args = parseCliArgs(argv.slice(1)).values;
  const enginePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!fs.existsSync(enginePath)) {
    throw new Error('Missing dist-worker/engine.mjs. Run "npm run build:worker" first.');
  }
  const engine = await import(enginePath);
  const { startMcpStdioServer } = await import(
    path.join(projectRoot, 'worker', 'mcp', 'server.mjs')
  );
  const workerUrl =
    typeof args['worker-url'] === 'string'
      ? args['worker-url'].trim()
      : process.env.QAFORGE_WORKER_URL;
  startMcpStdioServer({
    engine,
    workerUrl,
    apiKey: process.env.QAFORGE_API_KEY,
    brandName: process.env.QAFORGE_BRAND_NAME || 'ShipGage',
    defaultAllowPrivateTargets: args['allow-private'] === true,
  });
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'sourcemaps') {
    await handleSourcemapsCommand(argv);
    return;
  }
  if (argv[0] === 'mcp') {
    await handleMcpCommand(argv);
    return;
  }
  const isPrePush = argv[0] === 'pre-push';
  const args = parseCliArgs(isPrePush ? argv.slice(1) : argv).values;
  if (args.help) {
    console.log(
      [
        'Usage:',
        '  shipgage --url https://staging.internal [--out-dir ./shipgage-specs] [--junit ./shipgage-junit.xml] [--max-pages 10] [--fail-on-defect] [--fail-on-incomplete]',
        '  shipgage pre-push --url http://127.0.0.1:4173 [--max-pages 5]',
        '  shipgage mcp [--allow-private] [--worker-url https://worker.example.com]',
        '  shipgage sourcemaps upload --release <sha> [--project <id>] [--dry-run] <dir>',
      ].join('\n')
    );
    return;
  }
  const targetUrl = typeof args.url === 'string' ? args.url.trim() : '';
  if (!targetUrl) {
    console.error(
      'Usage: shipgage --url https://staging.internal [--out-dir ./shipgage-specs] [--junit ./shipgage-junit.xml] [--max-pages 10] [--fail-on-defect] [--fail-on-incomplete]'
    );
    process.exit(2);
  }

  const enginePath = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  if (!fs.existsSync(enginePath)) {
    throw new Error('Missing dist-worker/engine.mjs. Run "npm run build:worker" first.');
  }
  const engine = await import(enginePath);
  const allowPrivateTargets = args['no-private'] !== true;
  const ssrfCheck = engine.validateCrawlTargetUrl(targetUrl, {
    allowLocalhost: allowPrivateTargets,
  });
  if (!ssrfCheck.valid) {
    console.error(`[shipgage security] ${ssrfCheck.reason || 'Blocked target URL'}`);
    process.exit(2);
  }

  const parsedUrl = ssrfCheck.url;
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
    allowPrivateTargets,
    recordVideo: args.video === true,
    geminiApiKey: process.env.GEMINI_API_KEY,
    onLog: (/** @type {string} */ line) => {
      if (args.verbose) console.error(line);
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
      coverageGapsCount: run.coverageGaps?.length ?? 0,
      scriptsGenerated: run.scripts?.length ?? 0,
      durationMs: run.durationMs,
    })
  );

  const failOnDefect = args['fail-on-defect'] === true || isPrePush;
  const failOnIncomplete = args['fail-on-incomplete'] === true || isPrePush;
  if (failOnDefect && run.defectsCount > 0) {
    process.exit(1);
  }
  if (failOnIncomplete && run.status === 'COVERAGE_INCOMPLETE') {
    process.exit(3);
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  (() => {
    try {
      return (
        fs.realpathSync(path.resolve(process.argv[1])) ===
        fs.realpathSync(fileURLToPath(import.meta.url))
      );
    } catch {
      return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
    }
  })();

if (isDirectEntry) {
  const verboseFlag = process.argv.includes('--verbose');
  main().catch((err) => {
    console.error(formatCliError(err, verboseFlag));
    process.exit(1);
  });
}
