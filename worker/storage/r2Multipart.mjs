import crypto from 'node:crypto';
import { openScratchReadStream, removeScratchFile } from '../executor/scratch.mjs';

export const R2_MULTIPART_PART_SIZE_BYTES = 8 * 1024 * 1024;
export const R2_LIFECYCLE_ABORT_DAYS = 1;

/**
 * Returns the recommended R2 bucket lifecycle configuration to reap orphan multipart parts.
 *
 * @param {number} [daysAfterInitiation]
 */
export function buildR2LifecycleConfig(daysAfterInitiation = R2_LIFECYCLE_ABORT_DAYS) {
  return {
    Rules: [
      {
        ID: 'abort-incomplete-multipart-uploads',
        Status: 'Enabled',
        Filter: { Prefix: 'runs/' },
        AbortIncompleteMultipartUpload: {
          DaysAfterInitiation: daysAfterInitiation,
        },
      },
    ],
  };
}

/**
 * Extracts XML tag text without introducing heavy XML parser dependencies.
 *
 * @param {string} xml
 * @param {string} tag
 * @returns {string | null}
 */
function extractXmlTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

/**
 * Escapes XML entities for S3 CompleteMultipartUpload XML payloads.
 *
 * @param {string} val
 * @returns {string}
 */
function escapeXml(val) {
  return val.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Builds deterministic R2 URL helpers matching src/engine/r2Storage.ts when custom helpers are omitted.
 *
 * @param {{ accountId: string; bucket: string; publicBaseUrl?: string; endpointUrl?: string }} config
 * @param {string} objectKey
 */
function defaultPublicUrl(config, objectKey) {
  const cleanKey = objectKey.replace(/^\/+/, '');
  if (config.publicBaseUrl) {
    return `${config.publicBaseUrl}/${cleanKey}`;
  }
  const base = config.endpointUrl || `https://${config.accountId}.r2.cloudflarestorage.com`;
  return `${base}/${config.bucket}/${cleanKey}`;
}

/**
 * Initiates an S3-compatible multipart upload on Cloudflare R2 (`POST /{bucket}/{key}?uploads`).
 *
 * @param {{
 *   config: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl?: string; endpointUrl?: string };
 *   objectKey: string;
 *   contentType: string;
 *   signRequest: (params: any) => Promise<{ endpoint: string; headers: Record<string, string> }>;
 *   fetchFn?: typeof fetch;
 *   signal?: AbortSignal;
 * }} params
 * @returns {Promise<string>}
 */
export async function createMultipartUpload(params) {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const { endpoint, headers } = await params.signRequest({
    config: params.config,
    method: 'POST',
    objectKey: params.objectKey,
    query: { uploads: '' },
    body: new Uint8Array(0),
    contentType: params.contentType,
  });

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    signal: params.signal,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || `R2 createMultipartUpload failed (HTTP ${res.status})`);
  }
  const uploadId = extractXmlTag(text, 'UploadId');
  if (!uploadId) {
    throw new Error(`R2 createMultipartUpload response missing UploadId: ${text}`);
  }
  return uploadId;
}

/**
 * Uploads a single part (`PUT /{bucket}/{key}?partNumber=N&uploadId=ID`).
 *
 * @param {{
 *   config: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl?: string; endpointUrl?: string };
 *   objectKey: string;
 *   uploadId: string;
 *   partNumber: number;
 *   body: Uint8Array;
 *   signRequest: (params: any) => Promise<{ endpoint: string; headers: Record<string, string> }>;
 *   fetchFn?: typeof fetch;
 *   signal?: AbortSignal;
 * }} params
 * @returns {Promise<{ partNumber: number; etag: string }>}
 */
export async function uploadMultipartPart(params) {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const { endpoint, headers } = await params.signRequest({
    config: params.config,
    method: 'PUT',
    objectKey: params.objectKey,
    query: {
      partNumber: String(params.partNumber),
      uploadId: params.uploadId,
    },
    body: params.body,
  });

  const bodyCopy = new Uint8Array(params.body.byteLength);
  bodyCopy.set(params.body);

  const res = await fetchImpl(endpoint, {
    method: 'PUT',
    headers,
    body: bodyCopy,
    signal: params.signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `R2 uploadPart #${params.partNumber} failed (HTTP ${res.status})`);
  }
  const etag = res.headers.get('etag') || `"part-${params.partNumber}"`;
  return { partNumber: params.partNumber, etag };
}

/**
 * Finalizes an R2 multipart upload (`POST /{bucket}/{key}?uploadId=ID`).
 *
 * @param {{
 *   config: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl?: string; endpointUrl?: string };
 *   objectKey: string;
 *   uploadId: string;
 *   parts: Array<{ partNumber: number; etag: string }>;
 *   signRequest: (params: any) => Promise<{ endpoint: string; headers: Record<string, string> }>;
 *   createPresignedGetUrl?: (params: any) => Promise<string>;
 *   fetchFn?: typeof fetch;
 *   signal?: AbortSignal;
 * }} params
 * @returns {Promise<string>}
 */
export async function completeMultipartUpload(params) {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const partsXml = params.parts
    .slice()
    .sort((a, b) => a.partNumber - b.partNumber)
    .map(
      (p) =>
        `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`
    )
    .join('');
  const body = new TextEncoder().encode(
    `<CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`
  );

  const { endpoint, headers } = await params.signRequest({
    config: params.config,
    method: 'POST',
    objectKey: params.objectKey,
    query: { uploadId: params.uploadId },
    body,
    contentType: 'application/xml',
  });

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    body,
    signal: params.signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `R2 completeMultipartUpload failed (HTTP ${res.status})`);
  }

  if (params.config.publicBaseUrl || params.config.endpointUrl) {
    return defaultPublicUrl(params.config, params.objectKey);
  }
  if (params.createPresignedGetUrl) {
    return params.createPresignedGetUrl({
      config: params.config,
      objectKey: params.objectKey,
    });
  }
  return defaultPublicUrl(params.config, params.objectKey);
}

/**
 * Aborts an in-flight multipart upload (`DELETE /{bucket}/{key}?uploadId=ID`) to free partial parts.
 *
 * @param {{
 *   config: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl?: string; endpointUrl?: string };
 *   objectKey: string;
 *   uploadId: string;
 *   signRequest: (params: any) => Promise<{ endpoint: string; headers: Record<string, string> }>;
 *   fetchFn?: typeof fetch;
 * }} params
 */
export async function abortMultipartUpload(params) {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const { endpoint, headers } = await params.signRequest({
    config: params.config,
    method: 'DELETE',
    objectKey: params.objectKey,
    query: { uploadId: params.uploadId },
    body: new Uint8Array(0),
  });

  const res = await fetchImpl(endpoint, {
    method: 'DELETE',
    headers,
  });
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `R2 abortMultipartUpload failed (HTTP ${res.status})`);
  }
}

/**
 * Streams a scratch file to R2 in `partSizeBytes` (default 8 MiB) chunks, computes SHA-256 and
 * exact byte size, aborts automatically on error/cancellation, and optionally deletes the file.
 *
 * @param {{
 *   config: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl?: string; endpointUrl?: string };
 *   filePath: string;
 *   objectKey: string;
 *   contentType: string;
 *   signRequest: (params: any) => Promise<{ endpoint: string; headers: Record<string, string> }>;
 *   createPresignedGetUrl?: (params: any) => Promise<string>;
 *   partSizeBytes?: number;
 *   deleteAfterUpload?: boolean;
 *   fetchFn?: typeof fetch;
 *   signal?: AbortSignal;
 *   onUploadStarted?: (uploadId: string) => void;
 * }} params
 * @returns {Promise<{
 *   objectKey: string;
 *   url: string;
 *   sha256: string;
 *   bytes: number;
 *   contentType: string;
 *   partsCount: number;
 *   uploadId: string;
 * }>}
 */
export async function streamScratchFileToR2Multipart(params) {
  const partSize = Math.max(64, params.partSizeBytes ?? R2_MULTIPART_PART_SIZE_BYTES);
  const uploadId = await createMultipartUpload({
    config: params.config,
    objectKey: params.objectKey,
    contentType: params.contentType,
    signRequest: params.signRequest,
    fetchFn: params.fetchFn,
    signal: params.signal,
  });
  params.onUploadStarted?.(uploadId);

  const hash = crypto.createHash('sha256');
  let totalBytes = 0;
  /** @type {Array<{ partNumber: number; etag: string }>} */
  const parts = [];
  let partNumber = 1;
  /** @type {Buffer[]} */
  let bufferedChunks = [];
  let bufferedLen = 0;

  const flushPart = async () => {
    if (bufferedLen === 0) return;
    const partBuf = Buffer.concat(bufferedChunks, bufferedLen);
    bufferedChunks = [];
    bufferedLen = 0;
    const uploaded = await uploadMultipartPart({
      config: params.config,
      objectKey: params.objectKey,
      uploadId,
      partNumber,
      body: new Uint8Array(partBuf),
      signRequest: params.signRequest,
      fetchFn: params.fetchFn,
      signal: params.signal,
    });
    parts.push(uploaded);
    partNumber += 1;
  };

  try {
    const stream = openScratchReadStream(params.filePath);
    for await (const rawChunk of stream) {
      if (params.signal?.aborted) {
        throw new Error('R2 multipart upload aborted');
      }
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      hash.update(chunk);
      totalBytes += chunk.length;

      let offset = 0;
      while (offset < chunk.length) {
        const remainingForPart = partSize - bufferedLen;
        const sliceEnd = Math.min(chunk.length, offset + remainingForPart);
        const sub = chunk.subarray(offset, sliceEnd);
        bufferedChunks.push(sub);
        bufferedLen += sub.length;
        offset = sliceEnd;
        if (bufferedLen >= partSize) {
          await flushPart();
        }
      }
    }

    if (parts.length === 0 || bufferedLen > 0) {
      if (bufferedLen === 0) {
        // Empty artifact still needs 1 valid part
        bufferedChunks.push(Buffer.alloc(0));
      }
      await flushPart();
    }

    const url = await completeMultipartUpload({
      config: params.config,
      objectKey: params.objectKey,
      uploadId,
      parts,
      signRequest: params.signRequest,
      createPresignedGetUrl: params.createPresignedGetUrl,
      fetchFn: params.fetchFn,
      signal: params.signal,
    });

    if (params.deleteAfterUpload !== false) {
      await removeScratchFile(params.filePath);
    }

    return {
      objectKey: params.objectKey,
      url,
      sha256: hash.digest('hex'),
      bytes: totalBytes,
      contentType: params.contentType,
      partsCount: parts.length,
      uploadId,
    };
  } catch (err) {
    await abortMultipartUpload({
      config: params.config,
      objectKey: params.objectKey,
      uploadId,
      signRequest: params.signRequest,
      fetchFn: params.fetchFn,
    }).catch(() => {});
    throw err;
  }
}
