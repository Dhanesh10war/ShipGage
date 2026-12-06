import type { Project, TestRun } from '../types';
import { buildDefaultProjects } from '../data/mockTargets';
import {
  decryptStorageState,
  getOrCreateDeviceVaultSecret,
  getSessionVaultPassphrase,
} from '../engine/authInjector';
import { synthesizePlaywrightScript } from '../engine/scriptSynthesizer';

const PROJECTS_STORAGE_KEY = 'qaforge_projects_v1';
const RUNS_STORAGE_KEY = 'qaforge_runs_v1';
const IDB_NAME = 'qaforge_db';
const IDB_STORE = 'test_runs';

function isBrowserStorageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function buildSeedRuns(projects: Project[]): TestRun[] {
  const healthyProj = projects.find((p) => p.mockTargetId === 'mock-healthy-app') ?? projects[0];
  const netProj = projects.find((p) => p.mockTargetId === 'mock-network-500') ?? projects[0];
  const now = Date.now();

  const healthyRun: TestRun = {
    id: 'run-seed-healthy',
    projectId: healthyProj.id,
    projectName: healthyProj.name,
    targetUrl: healthyProj.baseUrl,
    triggerType: 'CI_PULL_REQUEST',
    status: 'PASSED',
    executionMode: 'browser-sandbox',
    pagesCrawledCount: 2,
    actionsExecutedCount: 5,
    defectsCount: 0,
    intermittentWarningsCount: 1,
    durationMs: 1420,
    crawlNodes: [],
    steps: [
      {
        stepIndex: 1,
        actionType: 'goto',
        targetLocator: 'page.goto',
        targetLabel: healthyProj.baseUrl,
        urlBefore: 'about:blank',
        urlAfter: healthyProj.baseUrl,
        domSummaryBefore: 'Fresh isolated context',
        domSummaryAfter: 'AcmeSaaS — Workspace Portal | 5 interactive nodes',
        durationMs: 42,
        timestamp: new Date(now - 300_000).toISOString(),
      },
      {
        stepIndex: 2,
        actionType: 'fill',
        targetLocator: "page.getByLabel('Work Email')",
        targetLabel: 'Work Email',
        inputValue: 'test+qaforge@example.com',
        urlBefore: healthyProj.baseUrl,
        urlAfter: healthyProj.baseUrl,
        domSummaryBefore: 'Workspace Onboarding form',
        domSummaryAfter: 'Work Email populated',
        durationMs: 18,
        timestamp: new Date(now - 299_000).toISOString(),
      },
      {
        stepIndex: 3,
        actionType: 'click',
        targetLocator: "page.getByRole('button', { name: 'Save Workspace' })",
        targetLabel: 'Save Workspace',
        urlBefore: healthyProj.baseUrl,
        urlAfter: healthyProj.baseUrl,
        domSummaryBefore: 'Workspace Onboarding form',
        domSummaryAfter: 'Banner: Workspace saved — All checks healthy.',
        durationMs: 260,
        timestamp: new Date(now - 298_000).toISOString(),
      },
    ],
    defects: [
      {
        id: 'def-seed-intermittent',
        testRunId: 'run-seed-healthy',
        type: 'Network500',
        prdType: 'NETWORK_FAILURE',
        severity: 'MEDIUM',
        verificationStatus: 'INTERMITTENT_WARNING',
        reproductionCount: 0,
        reproducedSuccessfully: false,
        errorMessage:
          'Transient 503 on /api/telemetry did not reproduce across 2 replay runs (blocked false alarm)',
        pageUrl: healthyProj.baseUrl,
        failingLocator: "page.getByRole('button', { name: 'Save Workspace' })",
        httpStatus: 503,
        endpointUrl: `${healthyProj.baseUrl}/api/telemetry`,
        reproductionSteps: [],
        snapshots: [],
        createdAt: new Date(now - 297_000).toISOString(),
      },
    ],
    scripts: [],
    logs: [
      '[08:40:00] Crawled 2 states, executed 5 actions.',
      '[08:40:01] Replay Verification Gate blocked 1 flaky transient telemetry warning.',
      '[08:40:01] Run completed: PASSED (0 verified defects).',
    ],
    startedAt: new Date(now - 300_000).toISOString(),
    completedAt: new Date(now - 298_580).toISOString(),
  };

  const netStep1 = {
    stepIndex: 1,
    actionType: 'goto' as const,
    targetLocator: 'page.goto',
    targetLabel: netProj.baseUrl,
    urlBefore: 'about:blank',
    urlAfter: netProj.baseUrl,
    domSummaryBefore: 'Fresh isolated context',
    domSummaryAfter: 'CloudPay — Checkout | 3 interactive nodes',
    durationMs: 38,
    timestamp: new Date(now - 120_000).toISOString(),
    snapshotAfter: {
      stepIndex: 1,
      title: 'CloudPay — Checkout',
      url: netProj.baseUrl,
      viewport: { width: 390, height: 844 },
      domSignature: 'a81d02ff',
      domSummary: 'CloudPay — Checkout | 3 interactive nodes | 112 chars',
      htmlPreview:
        '<div class="card"><h1>Upgrade to Growth Plan</h1><label>Billing Email</label><input id="billing-email" /><label>Coupon Code</label><input id="coupon-code" /><button id="checkout-btn">Complete Checkout</button></div>',
      consoleEvents: [],
      networkEvents: [],
      capturedAt: new Date(now - 120_000).toISOString(),
    },
  };

  const netStep2 = {
    stepIndex: 2,
    actionType: 'fill' as const,
    targetLocator: "page.getByLabel('Billing Email')",
    targetLabel: 'Billing Email',
    inputValue: 'test+qaforge@example.com',
    urlBefore: netProj.baseUrl,
    urlAfter: netProj.baseUrl,
    domSummaryBefore: 'CloudPay — Checkout | 3 interactive nodes',
    domSummaryAfter: 'Billing Email filled with test+qaforge@example.com',
    durationMs: 14,
    timestamp: new Date(now - 119_500).toISOString(),
  };

  const netStep3 = {
    stepIndex: 3,
    actionType: 'click' as const,
    targetLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
    targetLabel: 'Complete Checkout',
    urlBefore: netProj.baseUrl,
    urlAfter: netProj.baseUrl,
    domSummaryBefore: 'Billing Email filled',
    domSummaryAfter: 'Error banner: Payment failed (500)',
    durationMs: 265,
    timestamp: new Date(now - 119_000).toISOString(),
    snapshotAfter: {
      stepIndex: 3,
      title: 'CloudPay — Checkout',
      url: netProj.baseUrl,
      viewport: { width: 390, height: 844 },
      domSignature: 'f391b7c2',
      domSummary: 'CloudPay — Checkout | Error banner rendered (HTTP 500)',
      htmlPreview:
        '<div class="card"><h1>Upgrade to Growth Plan</h1><div class="err">Payment failed (500)</div></div>',
      highlightedBox: { x: 24, y: 210, width: 190, height: 40 },
      consoleEvents: [],
      networkEvents: [
        {
          url: '/api/pay',
          method: 'POST',
          status: 500,
          requestPayload:
            '{"plan":"growth","email":"test+qaforge@example.com","coupon":"QAFORGE20"}',
          responseBody:
            '{"error":"PAYMENT_GATEWAY_TIMEOUT","message":"Stripe upstream returned 500 Internal Server Error"}',
          durationMs: 44,
          timestamp: new Date(now - 119_000).toISOString(),
        },
      ],
      capturedAt: new Date(now - 119_000).toISOString(),
    },
  };

  const netDefect = {
    id: 'def-seed-net500',
    testRunId: 'run-seed-net500',
    type: 'Network500' as const,
    prdType: 'NETWORK_FAILURE' as const,
    severity: 'CRITICAL' as const,
    verificationStatus: 'VERIFIED_DEFECT' as const,
    reproductionCount: 2,
    reproducedSuccessfully: true,
    errorMessage: 'HTTP 500 on POST /api/pay',
    pageUrl: netProj.baseUrl,
    failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
    httpStatus: 500,
    endpointUrl: '/api/pay',
    requestPayload: '{"plan":"growth","email":"test+qaforge@example.com","coupon":"QAFORGE20"}',
    responseBody:
      '{"error":"PAYMENT_GATEWAY_TIMEOUT","message":"Stripe upstream returned 500 Internal Server Error"}',
    stackTrace:
      'Response (500): {"error":"PAYMENT_GATEWAY_TIMEOUT","message":"Stripe upstream returned 500 Internal Server Error"}',
    reproductionSteps: [netStep1, netStep2, netStep3],
    snapshots: [netStep1.snapshotAfter!, netStep3.snapshotAfter!],
    createdAt: new Date(now - 118_500).toISOString(),
    scriptId: 'script-def-seed-net500',
  };

  const netScript = synthesizePlaywrightScript(netDefect, netProj);

  const failedNetRun: TestRun = {
    id: 'run-seed-net500',
    projectId: netProj.id,
    projectName: netProj.name,
    targetUrl: netProj.baseUrl,
    triggerType: 'MANUAL',
    status: 'FAILED',
    executionMode: 'browser-sandbox',
    pagesCrawledCount: 1,
    actionsExecutedCount: 4,
    defectsCount: 1,
    intermittentWarningsCount: 0,
    durationMs: 1840,
    crawlNodes: [],
    steps: [netStep1, netStep2, netStep3],
    defects: [netDefect],
    scripts: [netScript],
    logs: [
      '[08:43:00] Navigated to https://checkout-demo.qaforge.local',
      '[08:43:01] Filled Billing Email + Coupon Code, clicked Complete Checkout',
      '[08:43:01] Detected HTTP 500 on POST /api/pay',
      '[08:43:02] Replay Verification Gate confirmed defect (2/2 consecutive runs)',
      '[08:43:02] Synthesized Playwright test: ' + netScript.fileName,
    ],
    startedAt: new Date(now - 120_000).toISOString(),
    completedAt: new Date(now - 118_160).toISOString(),
  };

  return [failedNetRun, healthyRun];
}

export function loadProjects(): Project[] {
  if (!isBrowserStorageAvailable()) return buildDefaultProjects();
  try {
    const raw = window.localStorage.getItem(PROJECTS_STORAGE_KEY);
    if (!raw) {
      const defaults = buildDefaultProjects();
      saveProjects(defaults);
      return defaults;
    }
    const parsed = JSON.parse(raw) as Project[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return buildDefaultProjects();
    }
    return parsed.map((proj) => ({
      ...proj,
      storageStateLocked: Boolean(proj.encryptedStorageState && !proj.storageStateJson),
    }));
  } catch {
    return buildDefaultProjects();
  }
}

/**
 * Persists projects to localStorage while stripping plaintext `storageStateJson`
 * so session cookies/tokens are only stored encrypted at rest.
 */
export function saveProjects(projects: Project[]): void {
  if (!isBrowserStorageAvailable()) return;
  try {
    const sanitized = projects.map(
      ({ storageStateJson: _omittedPlaintext, storageStateLocked: _omittedLock, ...rest }) => rest
    );
    window.localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Asynchronously decrypts `project.encryptedStorageState` into memory-only
 * `storageStateJson` using either the device vault key or an explicit/session passphrase.
 */
export async function hydrateProjects(
  projects: Project[],
  explicitPassphrase?: string
): Promise<Project[]> {
  const activePassphrase = explicitPassphrase?.trim() || getSessionVaultPassphrase();
  let cachedDeviceSecret: string | null = null;

  return Promise.all(
    projects.map(async (project) => {
      if (project.storageStateJson || !project.encryptedStorageState) {
        return { ...project, storageStateLocked: false };
      }

      const payload = project.encryptedStorageState;
      const keyMode = payload.keyMode ?? 'device-vault';

      try {
        let secret: string | null = null;
        if (keyMode === 'passphrase') {
          secret = activePassphrase;
        } else {
          if (!cachedDeviceSecret) {
            cachedDeviceSecret = await getOrCreateDeviceVaultSecret();
          }
          secret = cachedDeviceSecret;
        }

        if (!secret) {
          return { ...project, storageStateLocked: true };
        }

        const decrypted = await decryptStorageState(payload, secret);
        return {
          ...project,
          storageStateJson: decrypted,
          storageStateLocked: false,
        };
      } catch {
        return {
          ...project,
          storageStateLocked: true,
        };
      }
    })
  );
}

export function loadTestRuns(projects: Project[]): TestRun[] {
  if (!isBrowserStorageAvailable()) return buildSeedRuns(projects);
  try {
    const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) {
      const seeds = buildSeedRuns(projects);
      window.localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(seeds));
      return seeds;
    }
    const parsed = JSON.parse(raw) as TestRun[];
    return Array.isArray(parsed) ? parsed : buildSeedRuns(projects);
  } catch {
    return buildSeedRuns(projects);
  }
}

export function saveTestRuns(runs: TestRun[]): void {
  if (!isBrowserStorageAvailable()) return;
  try {
    // Strip heavy PNG data URLs from localStorage to stay within 5MB quota; full artifacts persist in IndexedDB.
    const compactRuns = runs.slice(0, 30).map((run) => ({
      ...run,
      replayVideoUrl:
        run.replayVideoUrl && run.replayVideoUrl.startsWith('data:')
          ? undefined
          : run.replayVideoUrl,
      steps: run.steps.map((step) => ({
        ...step,
        snapshotBefore: step.snapshotBefore
          ? { ...step.snapshotBefore, screenshotDataUrl: undefined }
          : undefined,
        snapshotAfter: step.snapshotAfter
          ? { ...step.snapshotAfter, screenshotDataUrl: undefined }
          : undefined,
      })),
      defects: run.defects.map((def) => ({
        ...def,
        screenshotUrl: undefined,
        snapshots: def.snapshots.map((snap) => ({ ...snap, screenshotDataUrl: undefined })),
      })),
    }));
    window.localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(compactRuns));
  } catch {
    // Ignore storage quota errors
  }
  persistRunToIndexedDB(runs[0]).catch(() => {});
}

async function persistRunToIndexedDB(run?: TestRun): Promise<void> {
  if (!run || typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      try {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(run);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        resolve();
      }
    };
    req.onerror = () => resolve();
  });
}
