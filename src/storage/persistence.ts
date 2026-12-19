import type { Project, TestRun } from '../types';
import { buildDefaultProjects } from '../data/mockTargets';
import {
  decryptStorageState,
  getOrCreateDeviceVaultSecret,
  getSessionVaultPassphrase,
} from '../engine/authInjector';
import { clearProductEvents } from '../engine/telemetryEvents';

const PROJECTS_STORAGE_KEY = 'qaforge_projects_v1';
const RUNS_STORAGE_KEY = 'qaforge_runs_v1';
const IDB_NAME = 'qaforge_db';
const IDB_STORE = 'test_runs';

function isBrowserStorageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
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
    if (!Array.isArray(parsed)) {
      return buildDefaultProjects();
    }
    if (parsed.length === 0) {
      return [];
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

/**
 * Loads real executed TestRuns from localStorage. Starts empty (`[]`) cleanly on fresh
 * workspaces — never injects fabricated historical runs or ROI metrics.
 */
export function loadTestRuns(): TestRun[] {
  if (!isBrowserStorageAvailable()) return [];
  try {
    const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TestRun[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Hydrates compact localStorage runs with full PNG screenshots and WebM videos persisted in IndexedDB.
 */
export async function loadTestRunsWithArtifacts(baseRuns?: TestRun[]): Promise<TestRun[]> {
  const current = baseRuns ?? loadTestRuns();
  if (typeof indexedDB === 'undefined') return current;

  const fullMap = await readAllRunsFromIndexedDB();
  if (fullMap.size === 0) return current;

  return current.map((run) => {
    const hydrated = fullMap.get(run.id);
    return hydrated ?? run;
  });
}

export function saveTestRuns(runs: TestRun[]): void {
  if (!isBrowserStorageAvailable()) return;
  try {
    // Strip heavy base64 media payloads from localStorage to stay inside 5MB quota; full artifacts persist in IndexedDB.
    const compactRuns = runs.slice(0, 30).map((run) => ({
      ...run,
      replayVideoUrl:
        run.replayVideoUrl && run.replayVideoUrl.startsWith('data:')
          ? undefined
          : run.replayVideoUrl,
      steps: run.steps.map((step) => ({
        ...step,
        snapshotBefore: step.snapshotBefore
          ? {
              ...step.snapshotBefore,
              screenshotDataUrl: step.snapshotBefore.screenshotDataUrl?.startsWith('data:')
                ? undefined
                : step.snapshotBefore.screenshotDataUrl,
            }
          : undefined,
        snapshotAfter: step.snapshotAfter
          ? {
              ...step.snapshotAfter,
              screenshotDataUrl: step.snapshotAfter.screenshotDataUrl?.startsWith('data:')
                ? undefined
                : step.snapshotAfter.screenshotDataUrl,
            }
          : undefined,
      })),
      defects: run.defects.map((def) => ({
        ...def,
        screenshotUrl:
          def.screenshotUrl && def.screenshotUrl.startsWith('data:')
            ? undefined
            : def.screenshotUrl,
        snapshots: def.snapshots.map((snap) => ({
          ...snap,
          screenshotDataUrl: snap.screenshotDataUrl?.startsWith('data:')
            ? undefined
            : snap.screenshotDataUrl,
        })),
      })),
    }));
    window.localStorage.setItem(RUNS_STORAGE_KEY, JSON.stringify(compactRuns));
  } catch {
    // Ignore storage quota errors
  }

  for (const run of runs.slice(0, 15)) {
    persistRunToIndexedDB(run).catch(() => {});
  }
}

/**
 * Removes all locally stored runs, screenshots, videos, analytics, and project configs
 * so operators have explicit data-retention control.
 */
export async function clearAllWorkspaceData(
  options: { keepProjects?: boolean } = {}
): Promise<void> {
  if (isBrowserStorageAvailable()) {
    window.localStorage.removeItem(RUNS_STORAGE_KEY);
    if (!options.keepProjects) {
      window.localStorage.removeItem(PROJECTS_STORAGE_KEY);
      window.localStorage.removeItem('qaforge.demo_requests.v1');
      window.localStorage.removeItem('qaforge.local_team_invites.v1');
      window.localStorage.removeItem('qaforge_share_attribution');
    }
  }
  clearProductEvents();

  if (typeof indexedDB !== 'undefined') {
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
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

async function readAllRunsFromIndexedDB(): Promise<Map<string, TestRun>> {
  const map = new Map<string, TestRun>();
  if (typeof indexedDB === 'undefined') return map;

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readonly');
        const getAllReq = tx.objectStore(IDB_STORE).getAll();
        getAllReq.onsuccess = () => {
          const rows = (getAllReq.result as TestRun[] | undefined) ?? [];
          for (const row of rows) {
            if (row?.id) map.set(row.id, row);
          }
          db.close();
          resolve(map);
        };
        getAllReq.onerror = () => {
          db.close();
          resolve(map);
        };
      };
      req.onerror = () => resolve(map);
    } catch {
      resolve(map);
    }
  });
}
