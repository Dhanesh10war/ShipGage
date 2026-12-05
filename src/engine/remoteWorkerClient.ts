import type { Project, TestRun } from '../types';

/**
 * Client for dispatching autonomous Playwright audits to a remote worker endpoint
 * (Fly.io, Modal, or Cloudflare Browser Rendering worker) when QAForge is hosted
 * statically without a local Vite dev bridge.
 */
export async function runRemoteWorkerAudit(
  workerUrl: string,
  project: Project,
  options: { fetchFn?: typeof fetch } = {}
): Promise<TestRun> {
  const trimmed = workerUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Remote worker URL is empty.');
  }

  let endpoint: string;
  try {
    const parsed = new URL(trimmed);
    endpoint = parsed.pathname.endsWith('/audit') ? parsed.toString() : `${trimmed}/audit`;
  } catch {
    throw new Error(`Invalid remote worker URL: ${workerUrl}`);
  }

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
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
