#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

/** @param {string} flag */
function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return undefined;
}

/**
 * @param {string} url
 * @param {string} [expectedTypeSubstring]
 */
async function fetchOk(url, expectedTypeSubstring) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`GET ${url} returned HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') || '';
  if (expectedTypeSubstring && !contentType.toLowerCase().includes(expectedTypeSubstring)) {
    throw new Error(
      `GET ${url} expected content-type "${expectedTypeSubstring}", got "${contentType}"`
    );
  }
  return { status: res.status, contentType, text: await res.text() };
}

async function main() {
  const explicitBaseUrl = parseArg('--base-url');
  const explicitWorkerUrl = parseArg('--worker-url') || process.env.QAFORGE_SMOKE_WORKER_URL;

  const distIndex = path.join(projectRoot, 'dist', 'index.html');
  if (!explicitBaseUrl && !fs.existsSync(distIndex)) {
    throw new Error('dist/index.html missing. Run `npm run build` before `npm run smoke`.');
  }

  // Verify cache headers configuration file statically
  const headersPath = path.join(projectRoot, 'public', '_headers');
  const headersRaw = fs.readFileSync(headersPath, 'utf8');
  for (const requiredRule of [
    '/assets/*',
    'max-age=31536000, immutable',
    '/dashboard*',
    '/share/*',
    'private, no-store',
  ]) {
    if (!headersRaw.includes(requiredRule)) {
      throw new Error(`public/_headers missing required caching rule: ${requiredRule}`);
    }
  }

  /** @type {import('vite').PreviewServer | undefined} */
  let previewServer;
  const baseUrl = explicitBaseUrl
    ? explicitBaseUrl.replace(/\/$/, '')
    : await (async () => {
        previewServer = await preview({
          root: projectRoot,
          preview: { host: '127.0.0.1', port: 4179, strictPort: true },
        });
        return 'http://127.0.0.1:4179';
      })();

  try {
    const home = await fetchOk(`${baseUrl}/`, 'text/html');
    for (const marker of ['ShipGage', 'application/ld+json', 'og:image', 'rel="canonical"']) {
      if (!home.text.includes(marker)) {
        throw new Error(`Root HTML at ${baseUrl}/ missing required marker: ${marker}`);
      }
    }

    const routesToCheck = [
      '/platform',
      '/docs',
      '/security',
      '/features',
      '/pricing',
      '/demo',
      '/terms',
      '/privacy',
    ];
    for (const route of routesToCheck) {
      await fetchOk(`${baseUrl}${route}`, 'text/html');
    }

    const robots = await fetchOk(`${baseUrl}/robots.txt`, 'text/plain');
    if (!robots.text.includes('Sitemap:')) {
      throw new Error(`${baseUrl}/robots.txt missing Sitemap directive`);
    }

    const sitemap = await fetchOk(`${baseUrl}/sitemap.xml`, 'xml');
    if (!sitemap.text.includes('<urlset')) {
      throw new Error(`${baseUrl}/sitemap.xml missing <urlset>`);
    }

    for (const asset of ['/og-image.png', '/og-image.webp', '/shipgage-logo.svg']) {
      const res = await fetch(`${baseUrl}${asset}`);
      if (!res.ok) {
        throw new Error(`Asset ${baseUrl}${asset} failed with HTTP ${res.status}`);
      }
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength < 200) {
        throw new Error(`Asset ${baseUrl}${asset} looks truncated (${bytes.byteLength} bytes)`);
      }
    }

    let workerChecked = false;
    if (explicitWorkerUrl) {
      const workerBase = explicitWorkerUrl.replace(/\/$/, '');
      for (const endpoint of ['/health', '/readyz']) {
        const res = await fetch(`${workerBase}${endpoint}`);
        if (!res.ok) {
          throw new Error(`Worker ${workerBase}${endpoint} returned HTTP ${res.status}`);
        }
        const json = await res.json();
        if (!json?.ok) {
          throw new Error(`Worker ${workerBase}${endpoint} reported ok !== true`);
        }
      }
      workerChecked = true;
    }

    console.log(
      JSON.stringify({
        smoke: 'PASSED',
        baseUrl,
        routesVerified: ['/', '/features', '/pricing', '/demo', '/terms', '/privacy'],
        seoAssetsVerified: [
          '/robots.txt',
          '/sitemap.xml',
          '/og-image.png',
          '/og-image.webp',
          '/shipgage-logo.svg',
        ],
        workerChecked,
      })
    );
  } finally {
    previewServer?.httpServer?.close();
  }
}

main().catch((err) => {
  console.error(`[smoke-check error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
