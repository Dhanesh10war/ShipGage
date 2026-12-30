import type { TestRun } from '../types';

export interface R2StorageConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl?: string;
  endpointUrl?: string;
}

function getSubtle(): SubtleCrypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto SubtleCrypto is required for R2 SigV4 signing.');
  }
  return globalThis.crypto.subtle;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const buf = new Uint8Array(bytes.byteLength);
  buf.set(bytes);
  const digest = await getSubtle().digest('SHA-256', buf);
  return toHex(new Uint8Array(digest));
}

async function hmacSha256Raw(key: string | Uint8Array, message: string): Promise<Uint8Array> {
  const rawKey = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const keyBuf = new Uint8Array(rawKey.byteLength);
  keyBuf.set(rawKey);
  const cryptoKey = await getSubtle().importKey(
    'raw',
    keyBuf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await getSubtle().sign('HMAC', cryptoKey, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

export function buildR2ConfigFromEnv(
  env: Record<string, string | undefined>
): R2StorageConfig | null {
  const accountId = env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = env.R2_BUCKET?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBaseUrl: env.R2_PUBLIC_URL?.trim().replace(/\/+$/, ''),
    endpointUrl: env.R2_ENDPOINT_URL?.trim().replace(/\/+$/, ''),
  };
}

export function normalizeSafeR2ObjectKey(objectKey: string): string {
  const raw = String(objectKey || '').replace(/^\/+/, '');
  if (!raw || raw.includes('\0') || raw.includes('\\')) {
    throw new Error('Invalid R2 object key.');
  }
  const segments = raw.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..')) {
    throw new Error('Unsafe R2 object key path segment.');
  }
  return segments.join('/');
}

export function buildR2ObjectUrl(config: R2StorageConfig, objectKey: string): string {
  const cleanKey = normalizeSafeR2ObjectKey(objectKey);
  const base = config.endpointUrl || `https://${config.accountId}.r2.cloudflarestorage.com`;
  return `${base}/${config.bucket}/${cleanKey}`;
}

export function buildR2PublicUrl(config: R2StorageConfig, objectKey: string): string {
  const cleanKey = normalizeSafeR2ObjectKey(objectKey);
  if (config.publicBaseUrl) {
    return `${config.publicBaseUrl}/${cleanKey}`;
  }
  return buildR2ObjectUrl(config, cleanKey);
}

async function deriveAwsSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region = 'auto',
  service = 's3'
): Promise<Uint8Array> {
  const kDate = await hmacSha256Raw(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256Raw(kDate, region);
  const kService = await hmacSha256Raw(kRegion, service);
  return hmacSha256Raw(kService, 'aws4_request');
}

function buildCanonicalQueryString(query?: Record<string, string>): string {
  if (!query) return '';
  const entries = Object.entries(query).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
}

/**
 * Computes AWS Signature Version 4 headers for any Cloudflare R2 S3-compatible request
 * (PUT object, multipart POST/PUT/DELETE, or GET list).
 */
export async function signR2RequestHeaders(params: {
  config: R2StorageConfig;
  method: 'GET' | 'PUT' | 'POST' | 'DELETE';
  objectKey: string;
  query?: Record<string, string>;
  body?: Uint8Array;
  contentType?: string;
  timestamp?: Date;
}): Promise<{ endpoint: string; headers: Record<string, string> }> {
  const now = params.timestamp ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const baseEndpoint = buildR2ObjectUrl(params.config, params.objectKey);
  const canonicalQuery = buildCanonicalQueryString(params.query);
  const endpoint = canonicalQuery ? `${baseEndpoint}?${canonicalQuery}` : baseEndpoint;
  const parsedUrl = new URL(endpoint);
  const payloadHash = await sha256Hex(params.body ?? new Uint8Array(0));

  const canonicalHeaders =
    `host:${parsedUrl.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    params.method,
    parsedUrl.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kSigning = await deriveAwsSigningKey(
    params.config.secretAccessKey,
    dateStamp,
    region,
    service
  );
  const signature = toHex(await hmacSha256Raw(kSigning, stringToSign));

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (params.contentType) {
    headers['Content-Type'] = params.contentType;
  }

  return { endpoint, headers };
}

/**
 * Computes AWS Signature Version 4 headers for Cloudflare R2 S3-compatible PUT requests.
 */
export async function signR2PutHeaders(params: {
  config: R2StorageConfig;
  objectKey: string;
  body: Uint8Array;
  contentType: string;
  timestamp?: Date;
}): Promise<{ endpoint: string; headers: Record<string, string> }> {
  return signR2RequestHeaders({
    config: params.config,
    method: 'PUT',
    objectKey: params.objectKey,
    body: params.body,
    contentType: params.contentType,
    timestamp: params.timestamp,
  });
}

/**
 * Generates an AWS Signature V4 presigned GET URL for private R2 object access without exposing buckets publicly.
 */
export async function createR2PresignedGetUrl(params: {
  config: R2StorageConfig;
  objectKey: string;
  expiresInSec?: number;
  timestamp?: Date;
}): Promise<string> {
  const now = params.timestamp ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';
  const expiresIn = Math.max(60, Math.min(604_800, params.expiresInSec ?? 86_400));

  const endpoint = buildR2ObjectUrl(params.config, params.objectKey);
  const parsedUrl = new URL(endpoint);
  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  const queryParams = new URLSearchParams([
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${params.config.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresIn)],
    ['X-Amz-SignedHeaders', 'host'],
  ]);
  queryParams.sort();
  const canonicalQuery = queryParams.toString();

  const canonicalRequest = [
    'GET',
    parsedUrl.pathname,
    canonicalQuery,
    `host:${parsedUrl.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kSigning = await deriveAwsSigningKey(
    params.config.secretAccessKey,
    dateStamp,
    region,
    service
  );
  const signature = toHex(await hmacSha256Raw(kSigning, stringToSign));

  return `${endpoint}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function uploadBytesToR2(params: {
  config: R2StorageConfig;
  objectKey: string;
  body: Uint8Array;
  contentType: string;
  fetchFn?: typeof fetch;
}): Promise<string> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable for R2 upload.');
  }
  const { endpoint, headers } = await signR2PutHeaders({
    config: params.config,
    objectKey: params.objectKey,
    body: params.body,
    contentType: params.contentType,
  });

  const bodyCopy = new Uint8Array(params.body.byteLength);
  bodyCopy.set(params.body);

  const res = await fetchImpl(endpoint, {
    method: 'PUT',
    headers,
    body: bodyCopy,
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `R2 upload failed with HTTP ${res.status}`);
  }

  if (params.config.publicBaseUrl) {
    return buildR2PublicUrl(params.config, params.objectKey);
  }
  return createR2PresignedGetUrl({
    config: params.config,
    objectKey: params.objectKey,
  });
}

export function decodeDataUrlBytes(
  dataUrl: string
): { contentType: string; bytes: Uint8Array } | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1 || !dataUrl.startsWith('data:')) return null;
  const header = dataUrl.slice(5, commaIdx);
  if (!header.endsWith(';base64')) return null;
  const contentType = header.slice(0, -7);
  if (!contentType) return null;
  const base64 = dataUrl.slice(commaIdx + 1);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return {
      contentType,
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
    };
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { contentType, bytes };
}

/**
 * Uploads replay WebM video and verified defect screenshots from a TestRun into Cloudflare R2,
 * executing uploads concurrently (max 4 streams) and rewriting URLs on a shallow copy.
 */
export async function uploadRunArtifactsToR2(params: {
  run: TestRun;
  config: R2StorageConfig;
  fetchFn?: typeof fetch;
}): Promise<{ run: TestRun; uploadedUrls: string[] }> {
  const uploadedUrls: string[] = [];
  let replayVideoUrl = params.run.replayVideoUrl;
  let traceUrl = params.run.traceUrl;
  const nextDefects = [...params.run.defects];
  const tasks: Array<() => Promise<void>> = [];

  if (replayVideoUrl?.startsWith('data:video/')) {
    const decoded = decodeDataUrlBytes(replayVideoUrl);
    if (decoded) {
      tasks.push(async () => {
        const key = `runs/${params.run.id}/replay.webm`;
        replayVideoUrl = await uploadBytesToR2({
          config: params.config,
          objectKey: key,
          body: decoded.bytes,
          contentType: decoded.contentType,
          fetchFn: params.fetchFn,
        });
        uploadedUrls.push(replayVideoUrl);
      });
    }
  }

  if (traceUrl?.startsWith('data:application/zip')) {
    const decoded = decodeDataUrlBytes(traceUrl);
    if (decoded) {
      tasks.push(async () => {
        const key = `runs/${params.run.id}/trace.zip`;
        traceUrl = await uploadBytesToR2({
          config: params.config,
          objectKey: key,
          body: decoded.bytes,
          contentType: 'application/zip',
          fetchFn: params.fetchFn,
        });
        uploadedUrls.push(traceUrl);
      });
    }
  }

  for (let idx = 0; idx < nextDefects.length; idx += 1) {
    const defect = nextDefects[idx];
    if (defect.screenshotUrl?.startsWith('data:image/')) {
      const decoded = decodeDataUrlBytes(defect.screenshotUrl);
      if (decoded) {
        tasks.push(async () => {
          const key = `runs/${params.run.id}/defects/${defect.id}.png`;
          const screenshotUrl = await uploadBytesToR2({
            config: params.config,
            objectKey: key,
            body: decoded.bytes,
            contentType: decoded.contentType,
            fetchFn: params.fetchFn,
          });
          uploadedUrls.push(screenshotUrl);
          nextDefects[idx] = { ...defect, screenshotUrl };
        });
      }
    }
  }

  let nextIdx = 0;
  const workerCount = Math.min(4, tasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < tasks.length) {
        const current = nextIdx;
        nextIdx += 1;
        await tasks[current]();
      }
    })
  );

  return {
    run: {
      ...params.run,
      replayVideoUrl,
      traceUrl,
      defects: nextDefects,
      artifactUrls: uploadedUrls,
    },
    uploadedUrls,
  };
}
