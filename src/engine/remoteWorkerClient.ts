import { loadEarlyAccessPass } from '../storage/supabaseClient';
import type { DetectedDefect, Project, TestRun } from '../types';
import type { FastDefectReplayResult } from './playwrightRunner';
import type { VerifySpecResult } from './specVerifier';

function buildWorkerHeaders(workerAuthToken?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = workerAuthToken?.trim() || loadEarlyAccessPass().trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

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

async function readNdjsonStream(
  res: Response,
  onLog: (line: string) => void
): Promise<TestRun | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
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
      if (evt.type === 'log' && evt.line) onLog(evt.line);
      if (evt.type === 'error') throw new Error(evt.error || 'Worker stream failed.');
      if (evt.type === 'result' && evt.run) finalRun = evt.run;
    }
  }
  return finalRun;
}

/**
 * Client for dispatching autonomous Playwright audits to a remote worker endpoint.
 * When `onLog` is provided, prefers async durable job handles (`POST /jobs` -> `GET /jobs/:id/stream`),
 * falling back cleanly to `POST /audit/stream` and synchronous `POST /audit`.
 */
export async function runRemoteWorkerAudit(
  workerUrl: string,
  project: Project,
  options: {
    fetchFn?: typeof fetch;
    signal?: AbortSignal;
    workerAuthToken?: string;
    orgId?: string;
    onLog?: (line: string) => void;
  } = {}
): Promise<TestRun> {
  const base = normalizeBaseWorkerUrl(workerUrl);
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }
  const headers = buildWorkerHeaders(options.workerAuthToken);

  if (options.onLog && !base.endsWith('/audit')) {
    const jobCreateRes = await fetchImpl(`${base}/jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ project, orgId: options.orgId }),
      signal: options.signal,
    }).catch(() => null);

    if (jobCreateRes && jobCreateRes.status === 202) {
      const jobMeta = (await jobCreateRes.json()) as { jobId: string; streamUrl?: string };
      options.onLog(`Queued async worker job ${jobMeta.jobId}...`);
      const streamUrl = jobMeta.streamUrl || `${base}/jobs/${jobMeta.jobId}/stream`;
      const resolvedToken = options.workerAuthToken?.trim() || loadEarlyAccessPass().trim();
      const streamHeaders: Record<string, string> = resolvedToken
        ? { Authorization: `Bearer ${resolvedToken}` }
        : {};
      const streamRes = await fetchImpl(streamUrl, {
        headers: streamHeaders,
        signal: options.signal,
      });
      if (streamRes.ok) {
        const finalRun = await readNdjsonStream(streamRes, options.onLog);
        if (finalRun) return finalRun;
      }
    }

    const streamRes = await fetchImpl(`${base}/audit/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ project, orgId: options.orgId }),
      signal: options.signal,
    });

    if (streamRes.ok) {
      const finalRun = await readNdjsonStream(streamRes, options.onLog);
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
    headers,
    body: JSON.stringify({ project, orgId: options.orgId }),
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
 * Re-verifies a single defect's reproduction steps remotely (<5s) without running a full crawl.
 */
export async function replaySingleDefectRemotely(params: {
  project: Project;
  defect: DetectedDefect;
  playwrightBridgeAvailable?: boolean;
  remoteWorkerUrl?: string;
  workerAuthToken?: string;
  fetchFn?: typeof fetch;
}): Promise<FastDefectReplayResult> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable.');
  }

  const endpoint = params.playwrightBridgeAvailable
    ? '/api/replay-defect'
    : params.remoteWorkerUrl?.trim()
      ? `${normalizeBaseWorkerUrl(params.remoteWorkerUrl)}/replay-defect`
      : null;

  if (!endpoint) {
    throw new Error(
      'Targeted live replay requires either the local Vite Playwright bridge or a configured Remote Worker URL.'
    );
  }

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: buildWorkerHeaders(params.workerAuthToken),
    body: JSON.stringify({ project: params.project, defect: params.defect }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Targeted replay endpoint returned HTTP ${res.status}`);
  }
  return (await res.json()) as FastDefectReplayResult;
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
  workerAuthToken?: string;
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
    headers: buildWorkerHeaders(params.workerAuthToken),
    body: JSON.stringify({ fileName: params.fileName, codeContent: params.codeContent }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Verification endpoint returned HTTP ${res.status}`);
  }
  return (await res.json()) as VerifySpecResult;
}

/**
 * Initiates a Stripe Checkout session via the configured QAForge worker control plane.
 */
export async function createBillingCheckoutSession(params: {
  workerUrl: string;
  workerAuthToken?: string;
  orgId: string;
  orgEmail?: string;
  planTier: 'growth' | 'enterprise';
  successUrl: string;
  cancelUrl: string;
  fetchFn?: typeof fetch;
}): Promise<{ id: string; url: string }> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const base = normalizeBaseWorkerUrl(params.workerUrl);
  const res = await fetchImpl(`${base}/billing/checkout`, {
    method: 'POST',
    headers: buildWorkerHeaders(params.workerAuthToken),
    body: JSON.stringify({
      orgId: params.orgId,
      orgEmail: params.orgEmail,
      planTier: params.planTier,
      successUrl: params.successUrl,
      cancelUrl: params.cancelUrl,
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Billing checkout failed (HTTP ${res.status})`);
  }
  return (await res.json()) as { id: string; url: string };
}
