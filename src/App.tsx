import { useEffect, useMemo, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { CloudSyncModal } from './components/CloudSyncModal';
import { CodeModal } from './components/CodeModal';
import { DefectInspector } from './components/DefectInspector';
import { GitHubIssueModal } from './components/GitHubIssueModal';
import { Header } from './components/Header';
import { MetricsBar } from './components/MetricsBar';
import { ProjectConfigModal } from './components/ProjectConfigModal';
import { TestRunsQueue } from './components/TestRunsQueue';
import { setSessionVaultPassphrase } from './engine/authInjector';
import { runBrowserSandboxAudit } from './engine/browserRunner';
import { runRemoteWorkerAudit } from './engine/remoteWorkerClient';
import {
  hydrateProjects,
  loadProjects,
  loadTestRuns,
  saveProjects,
  saveTestRuns,
} from './storage/persistence';
import { loadSupabaseSession, type SupabaseSession } from './storage/supabaseClient';
import type { DetectedDefect, PlaywrightScript, Project, TestRun } from './types';

export default function App() {
  const [projects, setProjects] = useState<Project[]>(() => loadProjects());
  const [runs, setRuns] = useState<TestRun[]>(() => loadTestRuns(loadProjects()));
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => loadProjects()[0]?.id ?? ''
  );
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    () => loadTestRuns(loadProjects())[0]?.id ?? null
  );

  const [configModalState, setConfigModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
  }>({ open: false, mode: 'edit' });
  const [activeCodeScript, setActiveCodeScript] = useState<PlaywrightScript | null>(null);
  const [activeGitHubPayload, setActiveGitHubPayload] = useState<{
    defect: DetectedDefect;
    script?: PlaywrightScript;
  } | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [vaultUnlockInput, setVaultUnlockInput] = useState('');
  const [playwrightBridgeAvailable, setPlaywrightBridgeAvailable] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [supabaseSession, setSupabaseSession] = useState<SupabaseSession | null>(() =>
    loadSupabaseSession()
  );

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

    if (import.meta.env.DEV) {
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

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0],
    [projects, selectedProjectId]
  );

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId]
  );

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

  const handleRunAudit = async () => {
    if (!selectedProject || runningCount > 0) return;
    if (selectedProject.storageStateLocked) {
      setAuditError(
        `Storage state for "${selectedProject.name}" is encrypted. Unlock the vault passphrase before running an audit.`
      );
      return;
    }
    setAuditError(null);

    const usePlaywrightRemote =
      !selectedProject.mockTargetId &&
      (playwrightBridgeAvailable || Boolean(effectiveRemoteWorkerUrl));

    const placeholderRunId = `run-live-${Date.now()}`;
    const placeholderRun: TestRun = {
      id: placeholderRunId,
      projectId: selectedProject.id,
      projectName: selectedProject.name,
      targetUrl: selectedProject.baseUrl,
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
      logs: [`Initializing autonomous audit for ${selectedProject.baseUrl}...`],
      startedAt: new Date().toISOString(),
    };

    setRuns((prev) => [placeholderRun, ...prev]);
    setSelectedRunId(placeholderRunId);

    try {
      let completedRun: TestRun;

      if (playwrightBridgeAvailable && !selectedProject.mockTargetId) {
        const res = await fetch('/api/audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: selectedProject }),
        });
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(errText || `Playwright bridge returned HTTP ${res.status}`);
        }
        completedRun = (await res.json()) as TestRun;
      } else if (!selectedProject.mockTargetId && effectiveRemoteWorkerUrl) {
        completedRun = await runRemoteWorkerAudit(effectiveRemoteWorkerUrl, selectedProject);
      } else {
        completedRun = await runBrowserSandboxAudit(selectedProject, {
          triggerType: 'MANUAL',
          callbacks: {
            onLog: (line) => {
              setRuns((prev) =>
                prev.map((r) => (r.id === placeholderRunId ? { ...r, logs: [...r.logs, line] } : r))
              );
            },
          },
        });
      }

      setRuns((prev) => {
        const next = prev.map((r) => (r.id === placeholderRunId ? completedRun : r));
        saveTestRuns(next);
        return next;
      });
      setSelectedRunId(completedRun.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuditError(msg);
      setRuns((prev) => {
        const next = prev.filter((r) => r.id !== placeholderRunId);
        saveTestRuns(next);
        return next;
      });
    }
  };

  return (
    <div className="min-h-screen bg-forge-bg text-slate-100">
      <Header
        projects={projects}
        selectedProjectId={selectedProject?.id ?? ''}
        onSelectProject={setSelectedProjectId}
        onRunAudit={handleRunAudit}
        onOpenConfig={(mode) => setConfigModalState({ open: true, mode })}
        onOpenCloudSync={() => setCloudModalOpen(true)}
        cloudConnected={Boolean(supabaseSession)}
        isRunning={runningCount > 0}
        runningCount={runningCount}
        playwrightBridgeAvailable={playwrightBridgeAvailable}
        remoteWorkerConfigured={Boolean(effectiveRemoteWorkerUrl)}
      />

      <main className="mx-auto max-w-[1440px] space-y-5 px-5 py-6">
        {selectedProject?.storageStateLocked && (
          <form
            onSubmit={handleUnlockVault}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
          >
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-amber-400" />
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
                className="h-8 rounded-lg border border-forge-border bg-forge-bg px-3 text-xs text-slate-100 outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-500 px-3 font-semibold text-slate-950 transition hover:bg-amber-400"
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
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            <strong>Audit Execution Notice:</strong> {auditError}
          </div>
        )}

        <MetricsBar runs={runs} />

        <TestRunsQueue
          runs={runs}
          selectedRunId={selectedRun?.id ?? null}
          onSelectRun={setSelectedRunId}
        />

        <DefectInspector
          key={selectedRun?.id ?? 'none'}
          run={selectedRun}
          project={projects.find((p) => p.id === selectedRun?.projectId) ?? selectedProject}
          playwrightBridgeAvailable={playwrightBridgeAvailable}
          onOpenCodeModal={(script) => setActiveCodeScript(script)}
          onOpenGitHubModal={(defect, script) => setActiveGitHubPayload({ defect, script })}
        />
      </main>

      {configModalState.open && (
        <ProjectConfigModal
          key={`${configModalState.mode}-${selectedProject?.id ?? 'new'}`}
          isOpen={configModalState.open}
          mode={configModalState.mode}
          initialProject={selectedProject}
          onClose={() => setConfigModalState((prev) => ({ ...prev, open: false }))}
          onSave={handleSaveProject}
        />
      )}

      <CodeModal script={activeCodeScript} onClose={() => setActiveCodeScript(null)} />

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
        onClose={() => setCloudModalOpen(false)}
      />
    </div>
  );
}
