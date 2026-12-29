import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { CloudSyncModal } from '../components/CloudSyncModal';
import { CodeModal } from '../components/CodeModal';
import { CommandPalette, type CommandPaletteAction } from '../components/CommandPalette';
import { DefectInspector } from '../components/DefectInspector';
import { GitHubIssueModal } from '../components/GitHubIssueModal';
import { Header } from '../components/Header';
import { LegalModal, type LegalTopic } from '../components/LegalModal';
import { MetricsBar } from '../components/MetricsBar';
import { OnboardingHero } from '../components/OnboardingHero';
import { ProjectConfigModal } from '../components/ProjectConfigModal';
import { QualityAnalyticsPanel } from '../components/QualityAnalyticsPanel';
import { TestRunsQueue } from '../components/TestRunsQueue';
import { ToastStack, type ToastNotice } from '../components/ToastStack';
import { AppShell } from '../components/app/AppShell';
import { BRAND } from '../config/brand';
import { setSessionVaultPassphrase } from '../engine/authInjector';
import { buildDefaultProjects } from '../data/mockTargets';
import { runBrowserSandboxAudit } from '../engine/browserRunner';
import { computeDefectSignature } from '../engine/defectSignature';
import { runRemoteWorkerAudit, submitDefectDisposition } from '../engine/remoteWorkerClient';
import { trackProductEvent } from '../engine/telemetryEvents';
import { useTheme } from '../hooks/useTheme';
import { isFeatureEnabled } from '../lib/featureFlags';
import {
  clearAllWorkspaceData,
  hydrateProjects,
  loadProjects,
  loadTestRuns,
  loadTestRunsWithArtifacts,
  saveProjects,
  saveTestRuns,
} from '../storage/persistence';
import {
  completeOAuthSessionFromHash,
  deleteProjectsFromSupabase,
  getSupabaseConfig,
  loadSupabaseSession,
  syncTestRunToSupabase,
  type SupabaseSession,
} from '../storage/supabaseClient';
import type {
  DefectDisposition,
  DetectedDefect,
  FixProposal,
  PlaywrightScript,
  Project,
  TestRun,
  TestRunStatus,
} from '../types';

async function streamLocalDevAudit(
  project: Project,
  options: { signal?: AbortSignal; onLog: (line: string) => void }
): Promise<TestRun> {
  const res = await fetch('/api/audit/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
    signal: options.signal,
  });

  if (res.ok && res.body) {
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
        if (evt.type === 'log' && evt.line) options.onLog(evt.line);
        if (evt.type === 'error') throw new Error(evt.error || 'Playwright bridge error');
        if (evt.type === 'result' && evt.run) finalRun = evt.run;
      }
    }
    if (finalRun) return finalRun;
  }

  const fallbackRes = await fetch('/api/audit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
    signal: options.signal,
  });
  if (!fallbackRes.ok) {
    const errText = await fallbackRes.text();
    throw new Error(errText || `Playwright bridge returned HTTP ${fallbackRes.status}`);
  }
  return (await fallbackRes.json()) as TestRun;
}

export interface DashboardPageProps {
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
}

export function DashboardPage({ theme: propTheme, onToggleTheme }: DashboardPageProps = {}) {
  const localTheme = useTheme();
  const theme = propTheme ?? localTheme.theme;
  const toggleTheme = onToggleTheme ?? localTheme.toggleTheme;
  const [projects, setProjects] = useState<Project[]>(() => loadProjects());
  const [runs, setRuns] = useState<TestRun[]>(() => loadTestRuns());
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => loadProjects()[0]?.id ?? ''
  );
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    () => loadTestRuns()[0]?.id ?? null
  );
  const [statusFilterOverride, setStatusFilterOverride] = useState<'ALL' | TestRunStatus>('ALL');
  const [verifiedScriptIds, setVerifiedScriptIds] = useState<string[]>([]);
  const analyticsEnabled = isFeatureEnabled('FF_ANALYTICS');
  const [dashboardTab, setDashboardTab] = useState<'runs' | 'quality'>('runs');

  const [configModalState, setConfigModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
  }>({ open: false, mode: 'edit' });
  const [activeCodePayload, setActiveCodePayload] = useState<{
    script: PlaywrightScript;
    defect: DetectedDefect | null;
  } | null>(null);
  const [activeGitHubPayload, setActiveGitHubPayload] = useState<{
    defect: DetectedDefect;
    script?: PlaywrightScript;
  } | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState('');
  const [vaultUnlockInput, setVaultUnlockInput] = useState('');
  const [playwrightBridgeAvailable, setPlaywrightBridgeAvailable] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [legalTopic, setLegalTopic] = useState<LegalTopic | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [workerHealthRecord, setWorkerHealthRecord] = useState<{
    url: string;
    status: 'online' | 'offline';
    latencyMs?: number;
  } | null>(null);
  const [supabaseSession, setSupabaseSession] = useState<SupabaseSession | null>(() =>
    loadSupabaseSession()
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((notice: Omit<ToastNotice, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { ...notice, id }]);
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    }
  }, []);

  const activeAbortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const needsHydration = projects.some((p) =>
      Boolean(p.encryptedStorageState && !p.storageStateJson)
    );
    if (needsHydration) {
      hydrateProjects(projects)
        .then((hydrated) => {
          if (active) setProjects(hydrated);
        })
        .catch(() => {});
    }

    if (runs.length > 0 && typeof indexedDB !== 'undefined') {
      loadTestRunsWithArtifacts(runs)
        .then((hydratedRuns) => {
          if (active && hydratedRuns !== runs) {
            setRuns(hydratedRuns);
          }
        })
        .catch(() => {});
    }

    if (typeof window !== 'undefined' && window.location.hash.includes('access_token=')) {
      const cfg = getSupabaseConfig();
      if (cfg) {
        completeOAuthSessionFromHash({
          config: cfg,
          hashFragment: window.location.hash,
        })
          .then((sess) => {
            if (active && sess) {
              setSupabaseSession(sess);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (typeof window !== 'undefined' && window.location.hash.includes('access_token=')) {
              window.history.replaceState(
                null,
                '',
                window.location.pathname + window.location.search
              );
            }
          });
      }
    }

    if (import.meta.env.DEV && import.meta.env.MODE !== 'test') {
      fetch('/api/health')
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (active && data && data.playwright === true) {
            setPlaywrightBridgeAvailable(true);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
    // Hydrate once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, []);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0],
    [projects, selectedProjectId]
  );

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  );

  const baselineScreenshotUrl = useMemo(() => {
    if (!selectedRun) return undefined;
    const passingRuns = runs.filter(
      (r) =>
        r.projectId === selectedRun.projectId && r.status === 'PASSED' && r.id !== selectedRun.id
    );
    for (const r of passingRuns) {
      for (const st of r.steps) {
        if (st.snapshotAfter?.screenshotDataUrl) {
          return st.snapshotAfter.screenshotDataUrl;
        }
      }
    }
    return undefined;
  }, [runs, selectedRun]);

  const runningCount = runs.filter((r) => r.status === 'RUNNING').length;

  const handleSaveProject = (updated: Project) => {
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === updated.id);
      const next = exists
        ? prev.map((p) => (p.id === updated.id ? updated : p))
        : [updated, ...prev];
      saveProjects(next);
      return next;
    });
    setSelectedProjectId(updated.id);
    pushToast({
      tone: 'success',
      title: `Saved target: ${updated.name}`,
      detail: updated.baseUrl,
    });
  };

  const handleBulkDeleteProjects = (projectIds: string[]) => {
    const idSet = new Set(projectIds);
    if (idSet.size === 0) return;
    const removedTargets = projects.filter((p) => idSet.has(p.id));
    setProjects((prev) => {
      const next = prev.filter((p) => !idSet.has(p.id));
      saveProjects(next);
      if (idSet.has(selectedProjectId)) {
        setSelectedProjectId(next[0]?.id ?? '');
      }
      return next;
    });
    const remoteIds = removedTargets.filter((p) => !p.mockTargetId).map((p) => p.id);
    if (supabaseSession && remoteIds.length > 0) {
      const cfg = getSupabaseConfig();
      if (cfg) {
        deleteProjectsFromSupabase({
          config: cfg,
          session: supabaseSession,
          projectIds: remoteIds,
        }).catch(() => {});
      }
    }
    pushToast({
      tone: 'info',
      title:
        removedTargets.length === 1
          ? `Removed target: ${removedTargets[0]?.name ?? projectIds[0]}`
          : `Removed ${removedTargets.length} target URLs`,
    });
  };

  const handleDeleteProject = (projectId: string) => {
    handleBulkDeleteProjects([projectId]);
  };

  const handleRestoreDemoProjects = () => {
    const defaults = buildDefaultProjects();
    setProjects((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const missing = defaults.filter((d) => !existingIds.has(d.id));
      const next = [...prev, ...missing];
      saveProjects(next);
      if (!selectedProjectId && next[0]) {
        setSelectedProjectId(next[0].id);
      }
      return next;
    });
    pushToast({
      tone: 'success',
      title: 'Restored built-in demo targets',
    });
  };

  const handleDeleteRun = (runId: string) => {
    setRuns((prev) => {
      const next = prev.filter((r) => r.id !== runId);
      saveTestRuns(next);
      if (selectedRunId === runId) {
        setSelectedRunId(next[0]?.id ?? null);
      }
      return next;
    });
    pushToast({
      tone: 'info',
      title: `Removed run ${runId}`,
    });
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultUnlockInput.trim()) return;
    setSessionVaultPassphrase(vaultUnlockInput.trim());
    const hydrated = await hydrateProjects(projects, vaultUnlockInput.trim());
    setProjects(hydrated);
    const stillLocked = hydrated.find((p) => p.id === selectedProject?.id)?.storageStateLocked;
    if (stillLocked) {
      setAuditError('Incorrect vault passphrase for this target.');
    } else {
      setAuditError(null);
      setVaultUnlockInput('');
    }
  };

  const effectiveRemoteWorkerUrl =
    selectedProject?.remoteWorkerUrl?.trim() ||
    (import.meta.env.VITE_QAFORGE_WORKER_URL as string | undefined)?.trim() ||
    '';

  useEffect(() => {
    if (!effectiveRemoteWorkerUrl || import.meta.env.MODE === 'test') return;
    let active = true;
    const base = effectiveRemoteWorkerUrl.replace(/\/+$/, '');
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    fetch(`${base}/health`)
      .then((res) => {
        const latencyMs = Math.max(
          1,
          Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
          )
        );
        if (!active) return;
        setWorkerHealthRecord({
          url: effectiveRemoteWorkerUrl,
          status: res.ok ? 'online' : 'offline',
          latencyMs,
        });
      })
      .catch(() => {
        if (!active) return;
        setWorkerHealthRecord({ url: effectiveRemoteWorkerUrl, status: 'offline' });
      });
    return () => {
      active = false;
    };
  }, [effectiveRemoteWorkerUrl]);

  const activeWorkerHealth =
    workerHealthRecord && workerHealthRecord.url === effectiveRemoteWorkerUrl
      ? { status: workerHealthRecord.status, latencyMs: workerHealthRecord.latencyMs }
      : undefined;

  const handleAbortAudit = useCallback(() => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    const abortedId = activeRunIdRef.current;
    activeRunIdRef.current = null;
    if (abortedId) {
      setRuns((prev) => {
        const next = prev.filter((r) => r.id !== abortedId);
        saveTestRuns(next);
        return next;
      });
    }
    setLiveStatusAnnouncement('Audit aborted.');
    trackProductEvent('audit_aborted');
  }, []);

  const executeAuditForProject = useCallback(
    async (targetProject: Project) => {
      if (!targetProject || runningCount > 0) return;
      if (targetProject.storageStateLocked) {
        setAuditError(
          `Storage state for "${targetProject.name}" is encrypted. Unlock the vault passphrase before running an audit.`
        );
        return;
      }

      const projectWorkerUrl =
        targetProject.remoteWorkerUrl?.trim() ||
        (import.meta.env.VITE_QAFORGE_WORKER_URL as string | undefined)?.trim() ||
        '';

      setAuditError(null);
      const usePlaywrightRemote =
        !targetProject.mockTargetId && (playwrightBridgeAvailable || Boolean(projectWorkerUrl));

      const controller = new AbortController();
      activeAbortRef.current = controller;

      const placeholderRunId = `run-live-${Date.now()}`;
      activeRunIdRef.current = placeholderRunId;

      const placeholderRun: TestRun = {
        id: placeholderRunId,
        projectId: targetProject.id,
        projectName: targetProject.name,
        targetUrl: targetProject.baseUrl,
        triggerType: 'MANUAL',
        status: 'RUNNING',
        executionMode: usePlaywrightRemote ? 'playwright-chromium' : 'browser-sandbox',
        pagesCrawledCount: 0,
        actionsExecutedCount: 0,
        defectsCount: 0,
        intermittentWarningsCount: 0,
        durationMs: 0,
        crawlNodes: [],
        steps: [],
        defects: [],
        scripts: [],
        logs: [`Initializing autonomous audit for ${targetProject.baseUrl}...`],
        startedAt: new Date().toISOString(),
      };

      setRuns((prev) => [placeholderRun, ...prev]);
      setSelectedRunId(placeholderRunId);
      setLiveStatusAnnouncement(`Audit started for ${targetProject.name}.`);
      trackProductEvent('audit_started', {
        projectName: targetProject.name,
        mode: usePlaywrightRemote ? 'playwright-chromium' : 'browser-sandbox',
      });

      const appendLog = (line: string) => {
        setRuns((prev) =>
          prev.map((r) => (r.id === placeholderRunId ? { ...r, logs: [...r.logs, line] } : r))
        );
      };

      try {
        let completedRun: TestRun;

        if (playwrightBridgeAvailable && !targetProject.mockTargetId) {
          completedRun = await streamLocalDevAudit(targetProject, {
            signal: controller.signal,
            onLog: appendLog,
          });
        } else if (!targetProject.mockTargetId && projectWorkerUrl) {
          completedRun = await runRemoteWorkerAudit(projectWorkerUrl, targetProject, {
            signal: controller.signal,
            workerAuthToken: supabaseSession?.accessToken,
            orgId: supabaseSession?.orgId,
            onLog: appendLog,
          });
        } else {
          completedRun = await runBrowserSandboxAudit(targetProject, {
            triggerType: 'MANUAL',
            callbacks: {
              onLog: appendLog,
              onStep: (step) => {
                setRuns((prev) =>
                  prev.map((r) =>
                    r.id === placeholderRunId
                      ? {
                          ...r,
                          steps: [...r.steps, step],
                          actionsExecutedCount: r.steps.length + 1,
                        }
                      : r
                  )
                );
              },
            },
          });
        }

        if (controller.signal.aborted) return;

        setRuns((prev) => {
          const next = prev.map((r) => (r.id === placeholderRunId ? completedRun : r));
          saveTestRuns(next);
          return next;
        });
        setSelectedRunId(completedRun.id);
        setLiveStatusAnnouncement(
          `Audit finished for ${targetProject.name}: ${completedRun.status}, ${completedRun.defectsCount} verified defects.`
        );
        pushToast({
          tone:
            completedRun.defectsCount > 0 || completedRun.status === 'COVERAGE_INCOMPLETE'
              ? 'info'
              : 'success',
          title:
            completedRun.defectsCount > 0
              ? `${completedRun.defectsCount} Verified Defect(s) Found`
              : completedRun.status === 'COVERAGE_INCOMPLETE'
                ? `Coverage Incomplete · ${targetProject.name}`
                : `Audit Passed · ${targetProject.name}`,
          detail: `${completedRun.projectName} · ${(completedRun.durationMs / 1000).toFixed(2)}s`,
        });
        trackProductEvent('audit_completed', {
          status: completedRun.status,
          defects: completedRun.defectsCount,
          flakyBlocked: completedRun.intermittentWarningsCount,
          durationMs: completedRun.durationMs,
        });
        if (supabaseSession && !targetProject.mockTargetId) {
          const cfg = getSupabaseConfig();
          if (cfg) {
            syncTestRunToSupabase({
              config: cfg,
              session: supabaseSession,
              run: completedRun,
            }).catch(() => {});
          }
        }
        if (completedRun.defectsCount > 0) {
          trackProductEvent('defect_verified', { count: completedRun.defectsCount });
        }
        if (completedRun.intermittentWarningsCount > 0) {
          trackProductEvent('flaky_blocked', { count: completedRun.intermittentWarningsCount });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setAuditError(msg);
        pushToast({ tone: 'error', title: 'Audit Failed', detail: msg });
        setLiveStatusAnnouncement(`Audit failed: ${msg}`);
        setRuns((prev) => {
          const next = prev.filter((r) => r.id !== placeholderRunId);
          saveTestRuns(next);
          return next;
        });
      } finally {
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null;
          activeRunIdRef.current = null;
        }
      }
    },
    [playwrightBridgeAvailable, pushToast, runningCount, supabaseSession]
  );

  const handleRunUrlAudit = (url: string) => {
    const parsed = new URL(url);
    const existing = projects.find(
      (p) => p.baseUrl.replace(/\/+$/, '') === url.replace(/\/+$/, '')
    );
    if (existing) {
      setSelectedProjectId(existing.id);
      void executeAuditForProject(existing);
      return;
    }

    const created: Project = {
      id: `proj-url-${Date.now()}`,
      name: parsed.hostname,
      baseUrl: url.replace(/\/$/, ''),
      allowedDomains: [parsed.hostname],
      destructiveActionsBlocked: true,
      remoteWorkerUrl: effectiveRemoteWorkerUrl || undefined,
      createdAt: new Date().toISOString(),
    };
    handleSaveProject(created);
    void executeAuditForProject(created);
  };

  const handleRunScenarioProject = useCallback(
    (projectId: string) => {
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;
      setSelectedProjectId(proj.id);
      void executeAuditForProject(proj);
    },
    [executeAuditForProject, projects]
  );

  const scenarioLaunchedRef = useRef(false);
  useEffect(() => {
    if (scenarioLaunchedRef.current || typeof window === 'undefined') return;
    const scenarioId = new URLSearchParams(window.location.search).get('scenario');
    if (scenarioId) {
      const proj = projects.find((p) => p.id === scenarioId);
      if (proj) {
        scenarioLaunchedRef.current = true;
        window.history.replaceState({}, '', window.location.pathname);
        const timer = window.setTimeout(() => {
          void executeAuditForProject(proj);
        }, 0);
        return () => window.clearTimeout(timer);
      }
    }
    return undefined;
  }, [executeAuditForProject, projects]);

  const handleJumpToNextBlocker = () => {
    const firstFailed = runs.find((r) => r.defectsCount > 0);
    if (firstFailed) {
      setStatusFilterOverride('FAILED');
      setSelectedRunId(firstFailed.id);
    }
  };

  const handleSaveEditedScript = (updatedScript: PlaywrightScript) => {
    setActiveCodePayload((prev) => (prev ? { ...prev, script: updatedScript } : null));
    setRuns((prev) => {
      const next = prev.map((run) => {
        if (!run.scripts.some((s) => s.id === updatedScript.id)) return run;
        return {
          ...run,
          scripts: run.scripts.map((s) => (s.id === updatedScript.id ? updatedScript : s)),
        };
      });
      saveTestRuns(next);
      return next;
    });
  };

  const resolveControlApiBase = () => effectiveRemoteWorkerUrl?.trim().replace(/\/+$/, '') || '';

  const handleBaselineAction = async (
    action: 'approve' | 'reject',
    defect: DetectedDefect
  ): Promise<void> => {
    const projectId = selectedRun?.projectId || selectedProject?.id;
    const sha256 = defect.baselineSha256;
    if (!projectId || !sha256) return;
    const vp = defect.snapshots[0]?.viewport;
    const viewport = vp ? `${vp.width}x${vp.height}` : '1280x800';
    const routeKey = defect.routeKey || new URL(defect.pageUrl).pathname || '/';
    const endpoint = `${resolveControlApiBase()}/api/baselines/${action}`;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          routeKey,
          viewport,
          browser: 'chromium',
          sha256,
          actorId: supabaseSession?.userId,
          masks: defect.baselineMasks,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        pushToast({
          tone: 'error',
          title: `Baseline ${action} note`,
          detail: errBody.error || `HTTP ${res.status}`,
        });
      }
    } catch {
      pushToast({
        tone: 'info',
        title: `Baseline ${action} saved locally`,
        detail: 'Connect control worker to sync across runs.',
      });
    }
  };

  const handleOpenFixPr = async (defect: DetectedDefect, proposal: FixProposal): Promise<void> => {
    const targetProject = projects.find((p) => p.id === selectedRun?.projectId) ?? selectedProject;
    if (!targetProject?.githubRepo?.trim()) {
      pushToast({
        tone: 'info',
        title: 'Repository slug needed',
        detail: 'Configure GitHub owner/repo in Project Settings or copy the unified diff.',
      });
      return;
    }
    const endpoint = `${resolveControlApiBase()}/api/fix-proposals/open-pr`;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: targetProject.githubRepo,
          prHeadBranch: proposal.baseBranch || 'qaforge-preview',
          expectedHeadSha: proposal.targetSha || 'HEAD',
          proposal,
          sourceFiles: {},
          defectSummary: defect.errorMessage,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        delivered?: boolean;
        prUrl?: string;
        missingPermissionsReason?: string;
        error?: string;
      };
      if (!res.ok || (!payload.delivered && payload.missingPermissionsReason)) {
        pushToast({
          tone: 'error',
          title: 'Fix PR not opened',
          detail: payload.missingPermissionsReason || payload.error || `HTTP ${res.status}`,
        });
        return;
      }
      if (payload.prUrl) {
        setRuns((prev) => {
          const next = prev.map((r) => ({
            ...r,
            defects: r.defects.map((d) =>
              d.id === defect.id && d.fixProposal
                ? { ...d, fixProposal: { ...d.fixProposal, prUrl: payload.prUrl } }
                : d
            ),
          }));
          saveTestRuns(next);
          return next;
        });
        pushToast({ tone: 'success', title: 'Fix PR Created', detail: payload.prUrl });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Fix PR request failed',
        detail: err instanceof Error ? err.message : 'Unable to reach control server.',
      });
    }
  };

  const handleDispositionDefect = async (
    defect: DetectedDefect,
    disposition: DefectDisposition
  ): Promise<void> => {
    const projectId = selectedRun?.projectId || selectedProject?.id || '';
    const sigInfo = defect.signatureHash
      ? { signature: defect.signatureHash, routeKey: defect.routeKey || '/' }
      : computeDefectSignature({
          projectId: projectId || 'default',
          vector: defect.type,
          routeKey: defect.routeKey || defect.pageUrl,
          message: defect.errorMessage,
        });
    const suppress =
      disposition === 'false_positive' ||
      disposition === 'third_party_noise' ||
      disposition === 'accepted_risk';

    setRuns((prev) => {
      const next = prev.map((r) => {
        if (!r.defects.some((d) => d.id === defect.id)) return r;
        const updatedDefects = r.defects.map((d) => {
          if (d.id !== defect.id) return d;
          return {
            ...d,
            disposition,
            suppressedByPolicy: suppress,
            verificationStatus: suppress
              ? ('INTERMITTENT_WARNING' as const)
              : ('VERIFIED_DEFECT' as const),
          };
        });
        const remainingVerified = updatedDefects.filter(
          (d) => d.verificationStatus === 'VERIFIED_DEFECT' && !d.suppressedByPolicy
        ).length;
        const updatedStatus: TestRunStatus =
          remainingVerified > 0
            ? 'FAILED'
            : (r.coverageGaps?.length ?? 0) > 0
              ? 'COVERAGE_INCOMPLETE'
              : 'PASSED';
        return {
          ...r,
          defects: updatedDefects,
          defectsCount: remainingVerified,
          intermittentWarningsCount: updatedDefects.length - remainingVerified,
          status: updatedStatus,
        };
      });
      saveTestRuns(next);
      return next;
    });

    const remoteBase = resolveControlApiBase();
    if (remoteBase && projectId) {
      try {
        await submitDefectDisposition({
          workerUrl: remoteBase,
          projectId,
          signature: sigInfo.signature,
          disposition,
          vector: defect.type,
          routeKey: sigInfo.routeKey,
          normalizedMessage: defect.errorMessage.slice(0, 500),
          actorId: supabaseSession?.userId,
        });
        pushToast({
          tone: 'success',
          title: suppress ? 'Signature muted on future runs' : 'Defect reopened',
          detail: `${defect.type} (${disposition}) saved to policy store.`,
        });
      } catch (err) {
        pushToast({
          tone: 'info',
          title: suppress ? 'Muted in workspace session' : 'Reopened locally',
          detail: err instanceof Error ? err.message : 'Connect control worker to sync policy.',
        });
      }
    } else {
      pushToast({
        tone: 'info',
        title: suppress ? `Marked as ${disposition}` : 'Reopened blocker',
        detail: `${sigInfo.routeKey} updated in local triage state.`,
      });
    }
  };

  const commandActions: CommandPaletteAction[] = [
    ...(selectedRun?.scripts[0]
      ? [
          {
            id: 'cmd-export-spec',
            label: `Edit & Export ${selectedRun.scripts[0].fileName}`,
            section: 'Active Defect',
            onSelect: () =>
              setActiveCodePayload({
                script: selectedRun.scripts[0],
                defect: selectedRun.defects[0] ?? null,
              }),
          },
        ]
      : []),
    {
      id: 'cmd-run-audit',
      label: `Run Audit on ${selectedProject?.name ?? 'Active Target'}`,
      section: 'Audit Actions',
      hint: 'Run',
      onSelect: () => {
        if (selectedProject) void executeAuditForProject(selectedProject);
      },
    },
    {
      id: 'cmd-demo-net500',
      label: 'Run Sandbox Target: Broken Checkout (HTTP 500)',
      section: 'Sandbox Targets',
      keywords: 'sandbox checkout network 500',
      onSelect: () => handleRunScenarioProject('proj-mock-network-500'),
    },
    {
      id: 'cmd-new-target',
      label: 'Add New Target Project',
      section: 'Targets',
      onSelect: () => setConfigModalState({ open: true, mode: 'create' }),
    },
    {
      id: 'cmd-config-target',
      label: 'Configure Selected Project',
      section: 'Targets',
      onSelect: () => setConfigModalState({ open: true, mode: 'edit' }),
    },
    {
      id: 'cmd-filter-failed',
      label: 'Jump to Next Verified Blocker',
      section: 'Triage',
      onSelect: handleJumpToNextBlocker,
    },
    {
      id: 'cmd-theme',
      label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
      section: 'Appearance',
      onSelect: toggleTheme,
    },
    {
      id: 'cmd-settings',
      label: 'Open Workspace Sync & Privacy Retention',
      section: 'Workspace',
      onSelect: () => setCloudModalOpen(true),
    },
    {
      id: 'cmd-clear-runs',
      label: 'Clear Local Runs & Artifacts',
      section: 'Data Retention',
      onSelect: () => {
        void clearAllWorkspaceData({ keepProjects: true }).then(() => {
          setRuns([]);
          setSelectedRunId(null);
        });
      },
    },
  ];

  return (
    <AppShell currentPath="/dashboard" runsCount={runs.length}>
      <div className="min-h-screen bg-forge-bg text-forge-ink">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-[3px] focus:bg-forge-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
        >
          Skip to verification workbench
        </a>

        <div className="sr-only" aria-live="polite">
          {liveStatusAnnouncement}
        </div>

        <Header
          projects={projects}
          selectedProjectId={selectedProject?.id ?? ''}
          onSelectProject={setSelectedProjectId}
          onDeleteProject={handleDeleteProject}
          onBulkDeleteProjects={handleBulkDeleteProjects}
          onRestoreDemoProjects={handleRestoreDemoProjects}
          onRunAudit={() => {
            if (selectedProject) void executeAuditForProject(selectedProject);
          }}
          onAbortAudit={handleAbortAudit}
          onOpenConfig={(mode) => setConfigModalState({ open: true, mode })}
          onOpenCloudSync={() => setCloudModalOpen(true)}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          theme={theme}
          onToggleTheme={toggleTheme}
          cloudConnected={Boolean(supabaseSession)}
          isRunning={runningCount > 0}
          runningCount={runningCount}
          playwrightBridgeAvailable={playwrightBridgeAvailable}
          remoteWorkerConfigured={Boolean(effectiveRemoteWorkerUrl)}
          workerHealth={activeWorkerHealth}
        />

        <div className="mx-auto max-w-[1480px] space-y-4 px-4 py-5 sm:px-6">
          {selectedProject?.storageStateLocked && (
            <form
              onSubmit={handleUnlockVault}
              className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-amber-700/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
            >
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Auth storage state for <strong>{selectedProject.name}</strong> is encrypted with a
                  passphrase. Unlock to inject session cookies into audits:
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={vaultUnlockInput}
                  onChange={(e) => setVaultUnlockInput(e.target.value)}
                  placeholder="Vault passphrase..."
                  aria-label="Dashboard vault passphrase"
                  className="h-8 rounded-none border border-forge-border bg-forge-bg px-3 text-xs text-forge-ink outline-none focus:border-forge-accent"
                />
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1.5 rounded-none bg-amber-500 px-3 font-semibold text-slate-950 transition hover:bg-amber-400"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  <span>Unlock Vault</span>
                </button>
              </div>
            </form>
          )}

          {auditError && (
            <div
              role="alert"
              className="rounded-none border border-rose-700/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
            >
              <strong>Audit Execution Notice:</strong> {auditError}
            </div>
          )}

          <OnboardingHero
            projects={projects}
            hasRuns={runs.length > 0}
            playwrightBridgeAvailable={playwrightBridgeAvailable}
            remoteWorkerConfigured={Boolean(effectiveRemoteWorkerUrl)}
            workerHealth={activeWorkerHealth}
            isRunning={runningCount > 0}
            onRunUrlAudit={handleRunUrlAudit}
            onRunScenarioProject={handleRunScenarioProject}
            onOpenWorkerConfig={() => setConfigModalState({ open: true, mode: 'edit' })}
          />

          {analyticsEnabled && (
            <div
              role="tablist"
              aria-label="Workbench Views"
              className="flex items-center gap-2 border-b border-forge-border pb-2"
            >
              <button
                type="button"
                role="tab"
                aria-selected={dashboardTab === 'runs'}
                onClick={() => setDashboardTab('runs')}
                className={`btn-press h-8 rounded-none px-3 font-mono text-[11px] font-light uppercase tracking-[0.08em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent ${
                  dashboardTab === 'runs'
                    ? 'bg-forge-accent text-white'
                    : 'border border-forge-border bg-forge-surface text-forge-muted hover:text-forge-ink'
                }`}
              >
                Run Queue
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dashboardTab === 'quality'}
                onClick={() => setDashboardTab('quality')}
                className={`btn-press h-8 rounded-none px-3 font-mono text-[11px] font-light uppercase tracking-[0.08em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent ${
                  dashboardTab === 'quality'
                    ? 'bg-forge-accent text-white'
                    : 'border border-forge-border bg-forge-surface text-forge-muted hover:text-forge-ink'
                }`}
              >
                Quality
              </button>
            </div>
          )}

          {analyticsEnabled && dashboardTab === 'quality' ? (
            <QualityAnalyticsPanel
              projectId={selectedProject?.id ?? null}
              workerBaseUrl={effectiveRemoteWorkerUrl}
            />
          ) : (
            <>
              <MetricsBar
                runs={runs}
                verifiedSpecCount={verifiedScriptIds.length}
                onJumpToNextBlocker={handleJumpToNextBlocker}
              />

              <TestRunsQueue
                runs={runs}
                selectedRunId={selectedRun?.id ?? null}
                onSelectRun={setSelectedRunId}
                onDeleteRun={handleDeleteRun}
                statusFilterOverride={statusFilterOverride}
                onStatusFilterChange={setStatusFilterOverride}
              />

              <DefectInspector
                key={selectedRun?.id ?? 'none'}
                run={selectedRun}
                project={projects.find((p) => p.id === selectedRun?.projectId) ?? selectedProject}
                playwrightBridgeAvailable={playwrightBridgeAvailable}
                baselineScreenshotUrl={baselineScreenshotUrl}
                onOpenCodeModal={(script, defect) => setActiveCodePayload({ script, defect })}
                onOpenGitHubModal={(defect, script) => setActiveGitHubPayload({ defect, script })}
                onApproveBaseline={(defect) => handleBaselineAction('approve', defect)}
                onRejectBaseline={(defect) => handleBaselineAction('reject', defect)}
                onOpenFixPr={handleOpenFixPr}
                onDispositionDefect={handleDispositionDefect}
                onNotify={(title, detail) => pushToast({ tone: 'info', title, detail })}
              />
            </>
          )}
        </div>

        {configModalState.open && (
          <ProjectConfigModal
            key={`${configModalState.mode}-${selectedProject?.id ?? 'new'}`}
            isOpen={configModalState.open}
            mode={configModalState.mode}
            initialProject={selectedProject}
            onClose={() => setConfigModalState((prev) => ({ ...prev, open: false }))}
            onSave={handleSaveProject}
            onDelete={handleDeleteProject}
            onDuplicate={handleSaveProject}
          />
        )}

        <CodeModal
          key={activeCodePayload?.script.id ?? 'code-closed'}
          script={activeCodePayload?.script ?? null}
          defect={activeCodePayload?.defect ?? null}
          project={projects.find((p) => p.id === selectedRun?.projectId) ?? selectedProject}
          playwrightBridgeAvailable={playwrightBridgeAvailable}
          onSaveEditedScript={handleSaveEditedScript}
          onVerifiedSpec={(scriptId, passed) => {
            if (passed) {
              setVerifiedScriptIds((prev) =>
                prev.includes(scriptId) ? prev : [...prev, scriptId]
              );
            }
          }}
          onClose={() => setActiveCodePayload(null)}
        />

        <GitHubIssueModal
          defect={activeGitHubPayload?.defect ?? null}
          project={projects.find((p) => p.id === selectedRun?.projectId) ?? selectedProject}
          script={activeGitHubPayload?.script}
          playwrightBridgeAvailable={playwrightBridgeAvailable}
          onClose={() => setActiveGitHubPayload(null)}
        />

        <CloudSyncModal
          isOpen={cloudModalOpen}
          session={supabaseSession}
          projects={projects}
          runs={runs}
          workerUrl={effectiveRemoteWorkerUrl}
          onSessionChange={setSupabaseSession}
          onMergeRemoteProjects={(remoteProjects) => {
            if (remoteProjects.length === 0) return;
            setProjects((prev) => {
              const byId = new Map(prev.map((p) => [p.id, p]));
              for (const rp of remoteProjects) {
                byId.set(rp.id, { ...byId.get(rp.id), ...rp });
              }
              const merged = Array.from(byId.values());
              saveProjects(merged);
              return merged;
            });
          }}
          onClearRuns={() => {
            setRuns([]);
            setSelectedRunId(null);
          }}
          onClose={() => setCloudModalOpen(false)}
        />

        <CommandPalette
          isOpen={commandPaletteOpen}
          theme={theme}
          actions={commandActions}
          onClose={() => setCommandPaletteOpen(false)}
        />

        <LegalModal topic={legalTopic} onClose={() => setLegalTopic(null)} />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />

        <footer className="border-t border-forge-border bg-forge-surface/60 px-4 py-4 text-[11px] text-forge-muted sm:px-6">
          <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2">
            <span>{BRAND.name} · 2x Replay Verification &amp; Playwright Exporter</span>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setLegalTopic('security')}
                className="hover:text-forge-ink"
              >
                Security
              </button>
              <button
                type="button"
                onClick={() => setLegalTopic('privacy')}
                className="hover:text-forge-ink"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => setLegalTopic('terms')}
                className="hover:text-forge-ink"
              >
                Terms
              </button>
              <code className="rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-mono text-[10px]">
                npx {BRAND.cliBin} --url ...
              </code>
            </div>
          </div>
        </footer>
      </div>
    </AppShell>
  );
}
