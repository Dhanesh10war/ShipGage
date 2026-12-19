import { SourceMapConsumer, type RawSourceMap } from 'source-map-js';
import type { ResolvedSourceFrame } from '../types';
import { isPrivateOrLoopbackHostname, validateCrawlTargetUrl } from './urlSecurity';

export const MAX_SOURCE_MAP_BYTES = 20 * 1024 * 1024; // 20 MiB
export const SOURCE_MAP_FETCH_TIMEOUT_MS = 5_000;

export interface ParsedStackFrame {
  functionName?: string;
  scriptUrl: string;
  line: number;
  column: number;
}

export interface UploadedSourceMapEntry {
  projectId: string;
  release: string;
  bundleSha: string;
  map: RawSourceMap;
}

/**
 * Extracts V8/Chromium JS stack frames containing URL, line, and 1-based column.
 */
export function parseStackTraceFrames(stackTrace: string): ParsedStackFrame[] {
  const frames: ParsedStackFrame[] = [];
  for (const line of stackTrace.split('\n')) {
    const trimmed = line.trim();
    const withFn = trimmed.match(/^at\s+([^\s(]+)\s+\((https?:\/\/[^\s)]+):(\d+):(\d+)\)$/);
    if (withFn) {
      frames.push({
        functionName: withFn[1],
        scriptUrl: withFn[2],
        line: Number(withFn[3]),
        column: Number(withFn[4]),
      });
      continue;
    }
    const bare = trimmed.match(/^at\s+(https?:\/\/[^\s)]+):(\d+):(\d+)$/);
    if (bare) {
      frames.push({
        scriptUrl: bare[1],
        line: Number(bare[2]),
        column: Number(bare[3]),
      });
    }
  }
  return frames;
}

/**
 * Normalizes `sources[]` paths from untrusted source maps, strictly rejecting absolute filesystem
 * paths, `..` traversal, and disallowed URL schemes (`file:`, `http:`, `javascript:`, etc.).
 * Only relative repo paths and `webpack://` paths (after prefix stripping) are accepted.
 */
export function normalizeSourceMapPath(rawSource: string): string | null {
  if (!rawSource || typeof rawSource !== 'string') return null;
  let cleaned = rawSource.trim().replace(/\\/g, '/');

  if (/^webpack:\/\//i.test(cleaned)) {
    cleaned = cleaned.replace(/^webpack:\/\/[^/]*\//i, '').replace(/^webpack:\/\//i, '');
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned)) {
    // Reject file:, http:, https:, C:, etc.
    return null;
  }

  if (cleaned.startsWith('/')) {
    return null;
  }

  const segments = cleaned.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0) return null;
  if (segments.some((s) => s === '..')) {
    return null;
  }

  return segments.join('/');
}

/**
 * Extracts `//# sourceMappingURL=...` from JS bundle source text.
 */
export function extractSourceMappingUrl(jsContent: string): string | null {
  const matches = jsContent.match(/\/\/[#@]\s*sourceMappingURL=([^\s\r\n]+)/g);
  if (!matches || matches.length === 0) return null;
  const last = matches[matches.length - 1];
  const eqIdx = last.indexOf('=');
  return eqIdx >= 0 ? last.slice(eqIdx + 1).trim() : null;
}

/**
 * Validates and resolves a remote or data-URI source map strictly within SSRF + same-origin guards.
 */
export async function loadSourceMapForBundle(params: {
  scriptUrl: string;
  bundleJs?: string;
  bundleSha?: string;
  projectId?: string;
  release?: string;
  uploadedMaps?: UploadedSourceMapEntry[];
  allowLocalhost?: boolean;
  fetchFn?: typeof fetch;
}): Promise<{ map: RawSourceMap | null; refusedReason?: string }> {
  // 1. Prefer CLI pre-uploaded source maps keyed by (projectId, release, bundleSha)
  if (params.uploadedMaps && params.projectId && params.release && params.bundleSha) {
    const match = params.uploadedMaps.find(
      (m) =>
        m.projectId === params.projectId &&
        m.release === params.release &&
        m.bundleSha === params.bundleSha
    );
    if (match) {
      return { map: match.map };
    }
  }

  if (!params.bundleJs) {
    return { map: null };
  }

  const mappingRef = extractSourceMappingUrl(params.bundleJs);
  if (!mappingRef) {
    return { map: null };
  }

  // 2a. Data URI maps allowed inline
  const dataMatch = mappingRef.match(/^data:application\/json(?:;charset=[^;]+)?;base64,(.+)$/i);
  if (dataMatch) {
    try {
      const jsonText = Buffer.from(dataMatch[1], 'base64').toString('utf8');
      return { map: JSON.parse(jsonText) as RawSourceMap };
    } catch {
      return { map: null, refusedReason: 'Malformed data-URI source map' };
    }
  }

  // 2b. Remote sourceMappingURL MUST be same-origin as bundle & pass urlSecurity.ts SSRF guard
  let bundleParsed: URL;
  let mapParsed: URL;
  try {
    bundleParsed = new URL(params.scriptUrl);
    mapParsed = new URL(mappingRef, bundleParsed);
  } catch {
    return { map: null, refusedReason: 'Malformed sourceMappingURL' };
  }

  if (mapParsed.origin !== bundleParsed.origin) {
    return {
      map: null,
      refusedReason: `Refused cross-origin source map URL ${mapParsed.origin} (expected ${bundleParsed.origin}).`,
    };
  }

  const security = validateCrawlTargetUrl(mapParsed.toString(), {
    allowLocalhost: params.allowLocalhost ?? false,
  });
  if (!security.valid) {
    return { map: null, refusedReason: security.reason };
  }
  if (!params.allowLocalhost && isPrivateOrLoopbackHostname(mapParsed.hostname)) {
    return {
      map: null,
      refusedReason: `Refused private/internal source map host ${mapParsed.hostname}.`,
    };
  }

  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { map: null };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), SOURCE_MAP_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(mapParsed.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: ac.signal,
    });
    if (!res.ok) {
      return { map: null, refusedReason: `Source map fetch returned HTTP ${res.status}` };
    }
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_SOURCE_MAP_BYTES) {
      return { map: null, refusedReason: `Source map exceeds ${MAX_SOURCE_MAP_BYTES} byte limit.` };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_SOURCE_MAP_BYTES) {
      return { map: null, refusedReason: `Source map exceeds ${MAX_SOURCE_MAP_BYTES} byte limit.` };
    }
    return { map: JSON.parse(buf.toString('utf8')) as RawSourceMap };
  } catch (err) {
    return {
      map: null,
      refusedReason: err instanceof Error ? err.message : 'Source map fetch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves minified stack frames against a `RawSourceMap` using `source-map-js`, sanitizing
 * returned `sources[]` repo paths and discarding unsafe traversal paths.
 */
export function resolveFramesWithRawMap(
  frames: ParsedStackFrame[],
  rawMap: Omit<RawSourceMap, 'version'> & { version: number | string }
): { resolvedFrames: ResolvedSourceFrame[]; rejectedSources: string[] } {
  const consumer = new SourceMapConsumer(rawMap as unknown as RawSourceMap);
  const resolvedFrames: ResolvedSourceFrame[] = [];
  const rejectedSources: string[] = [];

  for (const frame of frames) {
    const pos = consumer.originalPositionFor({
      line: frame.line,
      column: Math.max(0, frame.column - 1),
    });
    if (!pos.source || !pos.line) continue;
    const safePath = normalizeSourceMapPath(pos.source);
    if (!safePath) {
      rejectedSources.push(pos.source);
      continue;
    }
    resolvedFrames.push({
      file: safePath,
      line: pos.line,
      column: (pos.column ?? 0) + 1,
      name: pos.name || frame.functionName,
    });
  }

  return { resolvedFrames, rejectedSources };
}
