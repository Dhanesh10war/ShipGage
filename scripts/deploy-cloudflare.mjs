#!/usr/bin/env node
/**
 * Zero-dependency Cloudflare Workers Static Assets deployer for ShipGage (`dist/`).
 *
 * Uses the exact Cloudflare Direct Upload API flow when deploying from CI or terminals
 * where `cf` CLI is not globally installed:
 * 1. Builds asset manifest (32-char hex SHA-256 digest per file, excluding `_headers` file route)
 * 2. POST /accounts/:accountId/workers/scripts/:name/assets-upload-session
 * 3. POST /accounts/:accountId/workers/assets/upload?base64=true (per bucket)
 * 4. PUT /accounts/:accountId/workers/scripts/:name with assets JWT, SPA fallback, _headers, observability
 * 5. POST /accounts/:accountId/workers/scripts/:name/subdomain { enabled: true }
 *
 * Usage:
 *   node scripts/deploy-cloudflare.mjs --dry-run
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/deploy-cloudflare.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const MIME_BY_EXT = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
});

/**
 * Recursively collects asset files under `dir`, skipping `_headers` / `_redirects`.
 * @param {string} baseDir
 * @param {string} [subDir]
 * @returns {Array<{ routePath: string; fullPath: string; ext: string; mime: string }>}
 */
function collectAssetFiles(baseDir, subDir = '') {
  /** @type {Array<{ routePath: string; fullPath: string; ext: string; mime: string }>} */
  const out = [];
  const current = path.join(baseDir, subDir);
  if (!fs.existsSync(current)) return out;

  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const rel = subDir ? path.posix.join(subDir, entry.name) : entry.name;
    const full = path.join(baseDir, rel);
    if (entry.isDirectory()) {
      out.push(...collectAssetFiles(baseDir, rel));
    } else if (entry.isFile()) {
      if (rel === '_headers' || rel === '_redirects') continue;
      const ext = path.extname(entry.name).toLowerCase();
      out.push({
        routePath: `/${rel}`,
        fullPath: full,
        ext: ext ? ext.slice(1) : '',
        mime: MIME_BY_EXT[ext] || 'application/octet-stream',
      });
    }
  }
  return out;
}

/**
 * Builds Cloudflare Direct Upload manifest + base64 lookup map from `distDir`.
 * @param {string} distDir
 */
export function buildCloudflareAssetBundle(distDir = path.join(projectRoot, 'dist')) {
  const files = collectAssetFiles(distDir);
  if (files.length === 0) {
    throw new Error(`No build files found in ${distDir}. Run "npm run build" first.`);
  }

  /** @type {Record<string, { hash: string; size: number }>} */
  const manifest = {};
  /** @type {Record<string, { routePath: string; mime: string; b64: string }>} */
  const byHash = {};

  for (const file of files) {
    const bytes = fs.readFileSync(file.fullPath);
    const b64 = bytes.toString('base64');
    // Include MIME in digest so any MIME fix cleanly invalidates prior text/plain uploads.
    const hash = crypto
      .createHash('sha256')
      .update(`${b64}|${file.mime}`)
      .digest('hex')
      .slice(0, 32);
    manifest[file.routePath] = { hash, size: bytes.length };
    byHash[hash] = { routePath: file.routePath, mime: file.mime, b64 };
  }

  const headersPath = path.join(distDir, '_headers');
  const headersText = fs.existsSync(headersPath) ? fs.readFileSync(headersPath, 'utf8') : undefined;

  return { manifest, byHash, headersText };
}

/**
 * Performs an authenticated Cloudflare REST v4 call.
 * @param {string} url
 * @param {string} token
 * @param {RequestInit} init
 */
async function cfRequest(url, token, init) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const payload =
    /** @type {{ success?: boolean; result?: Record<string, unknown>; errors?: Array<{ message?: string }> }} */ (
      await res.json().catch(() => ({}))
    );
  if (!res.ok || payload.success === false) {
    const errText =
      payload.errors
        ?.map((e) => e.message)
        .filter(Boolean)
        .join('; ') || `HTTP ${res.status}`;
    throw new Error(`Cloudflare API error (${url}): ${errText}`);
  }
  return payload.result;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const workerName = (process.env.CLOUDFLARE_WORKER_NAME || 'shipgage').trim();
  const compatibilityDate = '2026-12-19';
  const distDir = path.join(projectRoot, 'dist');
  const bundle = buildCloudflareAssetBundle(distDir);

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          workerName,
          compatibilityDate,
          assetsCount: Object.keys(bundle.manifest).length,
          manifest: bundle.manifest,
          hasHeaders: Boolean(bundle.headersText),
        },
        null,
        2
      )
    );
    return;
  }

  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    console.error(
      'Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN. Run with --dry-run to inspect manifest, or set both env vars (or run "cf auth login && cf deploy").'
    );
    process.exit(2);
  }

  const apiBase = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}`;
  const session = /** @type {{ jwt?: string; buckets?: string[][] } | undefined} */ (
    await cfRequest(
      `${apiBase}/workers/scripts/${encodeURIComponent(workerName)}/assets-upload-session`,
      apiToken,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest: bundle.manifest }),
      }
    )
  );

  const uploadJwt = String(session?.jwt || '');
  if (!uploadJwt) {
    throw new Error('Failed to start Cloudflare assets upload session: missing JWT.');
  }
  let completionJwt = uploadJwt;
  const buckets = Array.isArray(session?.buckets) ? session.buckets : [];
  for (const bucket of buckets) {
    const form = new FormData();
    for (const hash of bucket) {
      const item = bundle.byHash[hash];
      if (!item) throw new Error(`Missing hashed asset ${hash} during upload.`);
      form.append(hash, new Blob([item.b64], { type: item.mime }), item.routePath.slice(1));
    }
    const uploadRes = /** @type {{ jwt?: string } | undefined} */ (
      await cfRequest(`${apiBase}/workers/assets/upload?base64=true`, uploadJwt, {
        method: 'POST',
        body: form,
      })
    );
    if (uploadRes?.jwt) {
      completionJwt = uploadRes.jwt;
    }
  }

  const workerEntryCode =
    'export default {\n  async fetch(request, env) {\n    return env.ASSETS.fetch(request);\n  },\n};\n';

  const metadata = {
    main_module: 'worker.mjs',
    compatibility_date: compatibilityDate,
    observability: { enabled: true, traces: { enabled: true } },
    bindings: [{ type: 'assets', name: 'ASSETS' }],
    assets: {
      jwt: completionJwt,
      config: {
        not_found_handling: 'single-page-application',
        ...(bundle.headersText ? { _headers: bundle.headersText } : {}),
      },
    },
  };

  const versionForm = new FormData();
  versionForm.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  versionForm.append(
    'worker.mjs',
    new Blob([workerEntryCode], { type: 'application/javascript+module' }),
    'worker.mjs'
  );
  await cfRequest(`${apiBase}/workers/scripts/${encodeURIComponent(workerName)}`, apiToken, {
    method: 'PUT',
    body: versionForm,
  });

  await cfRequest(
    `${apiBase}/workers/scripts/${encodeURIComponent(workerName)}/subdomain`,
    apiToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    }
  );

  const subRes = /** @type {{ subdomain?: string } | undefined} */ (
    await cfRequest(`${apiBase}/workers/subdomain`, apiToken, { method: 'GET' })
  );
  const subdomain = subRes?.subdomain || 'workers';
  const liveUrl = `https://${workerName}.${subdomain}.workers.dev`;
  const smokeRes = await fetch(liveUrl);
  const htmlContentType = smokeRes.headers.get('content-type') || '';
  if (!smokeRes.ok || !htmlContentType.toLowerCase().includes('text/html')) {
    throw new Error(
      `Live smoke check failed at ${liveUrl}: HTTP ${smokeRes.status} (content-type=${htmlContentType})`
    );
  }
  console.log(
    JSON.stringify(
      {
        deployed: true,
        workerName,
        url: liveUrl,
        contentType: htmlContentType,
      },
      null,
      2
    )
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[deploy-cloudflare error]', err);
    process.exit(1);
  });
}
