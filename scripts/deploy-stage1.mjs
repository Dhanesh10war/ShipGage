#!/usr/bin/env node
/**
 * Stage 1 Production Pre-Flight Checker & Deploy Plan Generator
 *
 * Verifies local build artifacts (including dist/_headers for Cloudflare Workers
 * Static Assets), confirms brand defaults, checks Stage 1 Fly worker env safety,
 * and prints non-destructive deploy commands for `cf` and `flyctl`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function runPreflight() {
  const distIndex = path.join(projectRoot, 'dist', 'index.html');
  const distHeaders = path.join(projectRoot, 'dist', '_headers');
  const distWorker = path.join(projectRoot, 'dist-worker', 'engine.mjs');
  const cfConfig = path.join(projectRoot, 'cloudflare.config.ts');
  const flyToml = path.join(projectRoot, 'worker', 'fly.toml');

  const checks = [
    { label: 'cloudflare.config.ts present', ok: fs.existsSync(cfConfig) },
    { label: 'worker/fly.toml present', ok: fs.existsSync(flyToml) },
    { label: 'Frontend build (dist/index.html) present', ok: fs.existsSync(distIndex) },
    { label: 'Security headers (dist/_headers) copied to build', ok: fs.existsSync(distHeaders) },
    { label: 'Worker bundle (dist-worker/engine.mjs) built', ok: fs.existsSync(distWorker) },
  ];

  const missing = checks.filter((c) => !c.ok);
  const envBrand = process.env.VITE_BRAND_NAME || 'ShipGage';
  const targetOrigin = process.env.QAFORGE_ALLOWED_ORIGIN || 'https://shipgage.qaforge.workers.dev';
  const suggestedSecret = crypto.randomBytes(24).toString('hex');
  const suggestedKms = crypto.randomBytes(32).toString('hex');

  console.log(
    JSON.stringify(
      {
        brand: envBrand,
        stage1FrontendUrl: targetOrigin,
        preflightChecks: checks,
        readyForDeploy: missing.length === 0,
        nextCommands: [
          '1. Install & sign in to Cloudflare CLI: npm install -g cf && cf auth login',
          `2. Deploy Frontend to Cloudflare Workers Static Assets: npm run build && cf deploy`,
          '3. Install & sign in to Fly CLI: fly auth login',
          '4. Create Fly app (first time): fly apps create shipgage-worker',
          `5. Set Stage 1 Fly worker secrets (example random keys generated locally):\n` +
            `   fly secrets set -a shipgage-worker \\\n` +
            `     QAFORGE_ROLE=all \\\n` +
            `     QAFORGE_ALLOWED_ORIGIN="${targetOrigin}" \\\n` +
            `     QAFORGE_WORKER_SECRET="${suggestedSecret}" \\\n` +
            `     QAFORGE_KMS_MASTER_KEY="${suggestedKms}" \\\n` +
            `     QAFORGE_EARLY_ACCESS_CODES="shipgage-pilot-2026"`,
          '6. Deploy Chromium worker: fly deploy . --config worker/fly.toml --dockerfile worker/Dockerfile --remote-only',
          '7. Rebuild & redeploy frontend with VITE_QAFORGE_WORKER_URL="https://shipgage-worker.fly.dev"',
        ],
      },
      null,
      2
    )
  );

  if (missing.length > 0) {
    console.error(
      `[deploy-stage1] Missing artifacts (${missing.map((m) => m.label).join(', ')}). Run "npm run build:worker && npm run build" first.`
    );
    process.exit(1);
  }
}

runPreflight();
