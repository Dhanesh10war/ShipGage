import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';

const execFileAsync = promisify(execFile);
const { Pool } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

export const TEST_ORG_ID = '00000000-0000-4000-8000-000000000001';
export const TEST_PROJECT_ID = '00000000-0000-4000-8000-000000000002';

/**
 * Picks a pseudo-random TCP port in `20000..49999` that does not currently accept connections,
 * avoiding `listen()`/`close()` calls that can leave the port lingering before Postgres/Redis bind.
 *
 * @returns {Promise<number>}
 */
export async function getFreePort() {
  for (let i = 0; i < 16; i += 1) {
    const candidate = 20000 + Math.floor(Math.random() * 29999);
    const inUse = await new Promise((resolve) => {
      const sock = net.connect({ host: '127.0.0.1', port: candidate });
      sock.setTimeout(100);
      sock.on('connect', () => {
        sock.destroy();
        resolve(true);
      });
      sock.on('timeout', () => {
        sock.destroy();
        resolve(true);
      });
      sock.on('error', () => {
        sock.destroy();
        resolve(false);
      });
    });
    if (!inUse) return candidate;
  }
  return 20000 + Math.floor(Math.random() * 29999);
}

/** @param {string} name */
export function resolvePgBin(name) {
  const dynamicDirs = [];
  try {
    if (fs.existsSync('/usr/lib/postgresql')) {
      const versions = fs
        .readdirSync('/usr/lib/postgresql')
        .filter((d) => /^\d+$/.test(d))
        .sort((a, b) => Number(b) - Number(a));
      for (const ver of versions) {
        dynamicDirs.push(`/usr/lib/postgresql/${ver}/bin/${name}`);
      }
    }
  } catch {
    // Ignore directory read errors and fall back to standard candidates
  }
  const candidates = [
    ...dynamicDirs,
    `/usr/lib/postgresql/17/bin/${name}`,
    `/usr/lib/postgresql/16/bin/${name}`,
    `/usr/lib/postgresql/15/bin/${name}`,
    `/usr/lib/postgresql/14/bin/${name}`,
    name,
  ];
  for (const c of candidates) {
    if (c.startsWith('/') && fs.existsSync(c)) return c;
  }
  return name;
}

/**
 * Starts a disposable local PostgreSQL cluster, applies v1 schema + Wave 1 migration, and seeds
 * a default organization & project row for RLS-compliant multi-tenant queries.
 */
export async function startEphemeralPostgres() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-pg-'));
  const initdbBin = resolvePgBin('initdb');
  const pgCtlBin = resolvePgBin('pg_ctl');

  await execFileAsync(initdbBin, [
    '-D',
    dataDir,
    '-A',
    'trust',
    '-U',
    'postgres',
    '--encoding=UTF8',
  ]);

  let port = 0;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    port = await getFreePort();
    try {
      await execFileAsync(pgCtlBin, [
        '-D',
        dataDir,
        '-o',
        `-k ${dataDir} -h 127.0.0.1 -p ${port}`,
        '-l',
        path.join(dataDir, 'postgres.log'),
        'start',
      ]);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) {
    let pgLog = '';
    try {
      pgLog = fs.readFileSync(path.join(dataDir, 'postgres.log'), 'utf8');
    } catch {
      // ignore missing log
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    throw new Error(`${msg}\npostgres.log:\n${pgLog}`);
  }

  const connectionString = `postgres://postgres@127.0.0.1:${port}/postgres`;
  const pool = new Pool({ connectionString, max: 20 });

  const schemaSql = fs.readFileSync(path.join(REPO_ROOT, 'supabase', 'schema.sql'), 'utf8');
  await pool.query(schemaSql);

  const migrationsDir = path.join(REPO_ROOT, 'supabase', 'migrations');
  if (fs.existsSync(migrationsDir)) {
    const upFiles = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.up.sql'))
      .sort();
    for (const file of upFiles) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await pool.query(sql);
    }
  }
  await pool.query(
    `INSERT INTO organizations (id, name) VALUES ($1::uuid, 'Test Org') ON CONFLICT DO NOTHING`,
    [TEST_ORG_ID]
  );
  await pool.query(
    `INSERT INTO projects (id, org_id, name, base_url, allowed_domains)
     VALUES ($1::uuid, $2::uuid, 'Test Project', 'http://127.0.0.1', ARRAY['127.0.0.1'])
     ON CONFLICT DO NOTHING`,
    [TEST_PROJECT_ID, TEST_ORG_ID]
  );

  return {
    port,
    connectionString,
    pool,
    async stop() {
      await pool.end().catch(() => {});
      await execFileAsync(pgCtlBin, ['-D', dataDir, 'stop', '-m', 'immediate']).catch(() => {});
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/**
 * Starts a disposable local `redis-server` on an ephemeral port (no RDB persistence).
 */
export async function startEphemeralRedis() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-redis-'));
  const port = await getFreePort();
  const proc = spawn(
    'redis-server',
    ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--dir', dir],
    {
      stdio: 'ignore',
    }
  );

  // Wait for TCP readiness
  const start = Date.now();
  while (Date.now() - start < 5_000) {
    const ready = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', () => {
        s.destroy();
        resolve(true);
      });
      s.on('error', () => resolve(false));
    });
    if (ready) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  return {
    port,
    redisUrl: `redis://127.0.0.1:${port}`,
    async stop() {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 100));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Starts an in-process S3/R2-compatible HTTP endpoint supporting single PUT and S3 Multipart
 * (`POST ?uploads`, `PUT ?partNumber&uploadId`, `POST ?uploadId`, `DELETE ?uploadId`, and GET).
 */
export async function startMockR2Server() {
  /** @type {Map<string, { body: Buffer; contentType: string; sha256: string }>} */
  const objects = new Map();
  /** @type {Map<string, { objectKey: string; contentType: string; parts: Map<number, { body: Buffer; etag: string }> }>} */
  const uploads = new Map();
  /** @type {Set<string>} */
  const abortedUploadIds = new Set();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      // Path: /{bucket}/{objectKey...}
      const cleanPath = url.pathname.replace(/^\/+/, '');
      const slashIdx = cleanPath.indexOf('/');
      const bucket = slashIdx >= 0 ? cleanPath.slice(0, slashIdx) : cleanPath;
      const objectKey = slashIdx >= 0 ? cleanPath.slice(slashIdx + 1) : '';

      if (req.method === 'POST' && url.searchParams.has('uploads')) {
        const uploadId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        uploads.set(uploadId, {
          objectKey,
          contentType: String(req.headers['content-type'] || 'application/octet-stream'),
          parts: new Map(),
        });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/xml');
        res.end(
          `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${objectKey}</Key><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`
        );
        return;
      }

      if (
        req.method === 'PUT' &&
        url.searchParams.has('partNumber') &&
        url.searchParams.has('uploadId')
      ) {
        const uploadId = url.searchParams.get('uploadId') || '';
        const partNumber = Number(url.searchParams.get('partNumber'));
        const rec = uploads.get(uploadId);
        if (!rec) {
          res.statusCode = 404;
          res.end('<Error><Code>NoSuchUpload</Code></Error>');
          return;
        }
        const etag = `"${crypto.createHash('md5').update(body).digest('hex')}"`;
        rec.parts.set(partNumber, { body, etag });
        res.statusCode = 200;
        res.setHeader('ETag', etag);
        res.end();
        return;
      }

      if (req.method === 'POST' && url.searchParams.has('uploadId')) {
        const uploadId = url.searchParams.get('uploadId') || '';
        const rec = uploads.get(uploadId);
        if (!rec) {
          res.statusCode = 404;
          res.end('<Error><Code>NoSuchUpload</Code></Error>');
          return;
        }
        const sortedParts = Array.from(rec.parts.entries()).sort(([a], [b]) => a - b);
        const combined = Buffer.concat(sortedParts.map(([, p]) => p.body));
        const sha256 = crypto.createHash('sha256').update(combined).digest('hex');
        objects.set(rec.objectKey, { body: combined, contentType: rec.contentType, sha256 });
        uploads.delete(uploadId);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/xml');
        res.end(
          `<CompleteMultipartUploadResult><Key>${rec.objectKey}</Key><ETag>"${sha256}"</ETag></CompleteMultipartUploadResult>`
        );
        return;
      }

      if (req.method === 'DELETE' && url.searchParams.has('uploadId')) {
        const uploadId = url.searchParams.get('uploadId') || '';
        uploads.delete(uploadId);
        abortedUploadIds.add(uploadId);
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.method === 'PUT' && objectKey) {
        const sha256 = crypto.createHash('sha256').update(body).digest('hex');
        objects.set(objectKey, {
          body,
          contentType: String(req.headers['content-type'] || 'application/octet-stream'),
          sha256,
        });
        res.statusCode = 200;
        res.end();
        return;
      }

      if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
        const prefix = url.searchParams.get('prefix') || '';
        const keys = Array.from(objects.keys()).filter((k) => k.startsWith(prefix));
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ keys }));
        return;
      }

      if (req.method === 'GET' && objectKey) {
        const found = objects.get(objectKey);
        if (!found) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', found.contentType);
        res.end(found.body);
        return;
      }

      res.statusCode = 404;
      res.end('Not found');
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const endpointUrl = `http://127.0.0.1:${port}`;

  return {
    port,
    endpointUrl,
    bucket: 'qaforge-test',
    objects,
    activeMultipartUploads: uploads,
    abortedUploadIds,
    envVars: {
      R2_ACCOUNT_ID: 'test-account',
      R2_ACCESS_KEY_ID: 'test-access-key',
      R2_SECRET_ACCESS_KEY: 'test-secret-key',
      R2_BUCKET: 'qaforge-test',
      R2_ENDPOINT_URL: endpointUrl,
      R2_PUBLIC_URL: `${endpointUrl}/qaforge-test`,
    },
    async stop() {
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}
