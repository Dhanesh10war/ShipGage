import { useEffect, useMemo, useState } from 'react';
import { CodeModal } from './components/CodeModal';
import { DefectInspector } from './components/DefectInspector';
import { GitHubIssueModal } from './components/GitHubIssueModal';
import { Header } from './components/Header';
import { MetricsBar } from './components/MetricsBar';
import { ProjectConfigModal } from './components/ProjectConfigModal';
import { TestRunsQueue } from './components/TestRunsQueue';
import { runBrowserSandboxAudit } from './engine/browserRunner';
import { loadProjects, loadTestRuns, saveProjects, saveTestRuns } from './storage/persistence';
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
  const [playwrightBridgeAvailable, setPlaywrightBridgeAvailable] = useState(false);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.playwright === true) {
          setPlaywrightBridgeAvailable(true);
        }
      })
      .catch(() => {});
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

  const handleRunAudit = async () => {
    if (!selectedProject || runningCount > 0) return;
    setAuditError(null);

    const placeholderRunId = `run-live-${Date.now()}`;
    const placeholderRun: TestRun = {
      id: placeholderRunId,
      projectId: selectedProject.id,
      projectName: selectedProject.name,
      targetUrl: selectedProject.baseUrl,
      triggerType: 'MANUAL',
      status: 'RUNNING',
      executionMode:
        playwrightBridgeAvailable && !selectedProject.mockTargetId
          ? 'playwright-chromium'
          : 'browser-sandbox',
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
        isRunning={runningCount > 0}
        runningCount={runningCount}
        playwrightBridgeAvailable={playwrightBridgeAvailable}
      />

      <main className="mx-auto max-w-[1440px] space-y-5 px-5 py-6">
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
        onClose={() => setActiveGitHubPayload(null)}
      />
    </div>
  );
}
