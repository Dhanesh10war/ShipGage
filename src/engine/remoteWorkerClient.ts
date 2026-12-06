import type { Project, TestRun } from '../types';
import type { VerifySpecResult } from './specVerifier';

function normalizeBaseWorkerUrl(workerUrl: string): string {
  const trimmed = workerUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Remote worker URL is empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid remote worker URL: ${workerUrl}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Remote worker URL must use http:// or https://');
  }
  return trimmed;
}

/**
 * Client for dispatching autonomous Playwright audits to a remote worker endpoint
 * (Fly.io, Modal, or standalone Docker worker) with streaming log support and cancellation.
 */
export async function runRemoteWorkerAudit(
  workerUrl: string,
  project: Project,
  options: {
    fetchFn?: typeof fetch;
    signal?: AbortSignal;
    onLog?: (line: string) => void;
  } = {}
): Promise<TestRun> {
  const base = normalizeBaseWorkerUrl(workerUrl);
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  // Prefer streaming NDJSON logs when caller provides onLog and worker supports /audit/stream
  if (options.onLog && !base.endsWith('/audit')) {
    const streamEndpoint = `${base}/audit/stream`;
    const streamRes = await fetchImpl(streamEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project }),
      signal: options.signal,
    });

    if (streamRes.ok && streamRes.body) {
      const reader = streamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalRun: TestRun | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          if (!rawLine.trim()) continue;
          const evt = JSON.parse(rawLine) as {
            type: 'log' | 'result' | 'error';
            line?: string;
            run?: TestRun;
            error?: string;
          };
          if (evt.type === 'log' && evt.line) options.onLog(evt.line);
          if (evt.type === 'error') throw new Error(evt.error || 'Worker stream failed.');
          if (evt.type === 'result' && evt.run) finalRun = evt.run;
        }
      }

      if (finalRun) return finalRun;
    } else if (streamRes.status !== 404) {
      const errText = await streamRes.text().catch(() => '');
      throw new Error(errText || `Remote worker returned HTTP ${streamRes.status}`);
    }
  }

  const parsed = new URL(base);
  const endpoint = parsed.pathname.endsWith('/audit') ? parsed.toString() : `${base}/audit`;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
    signal: options.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Remote worker returned HTTP ${response.status}`);
  }

  const run = (await response.json()) as TestRun;
  if (!run || !run.id || !Array.isArray(run.defects)) {
    throw new Error('Remote worker returned an invalid TestRun payload.');
  }
  return run;
}

/**
 * Executes a synthesized or user-edited Playwright `.spec.ts` file against a live target
 * via either the local Vite bridge (`/api/verify-spec`) or remote worker (`/verify-spec`).
 */
export async function verifyPlaywrightSpecRemotely(params: {
  fileName: string;
  codeContent: string;
  playwrightBridgeAvailable?: boolean;
  remoteWorkerUrl?: string;
  fetchFn?: typeof fetch;
}): Promise<VerifySpecResult> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable.');
  }

  const endpoint = params.playwrightBridgeAvailable
    ? '/api/verify-spec'
    : params.remoteWorkerUrl?.trim()
      ? `${normalizeBaseWorkerUrl(params.remoteWorkerUrl)}/verify-spec`
      : null;

  if (!endpoint) {
    throw new Error(
      'Live .spec.ts execution requires either the local Vite Playwright bridge (`npm run dev`) or a configured Remote Worker URL.'
    );
  }

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName: params.fileName, codeContent: params.codeContent }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Verification endpoint returned HTTP ${res.status}`);
  }
  return (await res.json()) as VerifySpecResult;
}
