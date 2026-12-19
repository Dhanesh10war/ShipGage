import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  Command,
  Moon,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { AppLink } from './AppLink';
import { BRAND } from '../config/brand';
import type { Project } from '../types';

interface HeaderProps {
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onDeleteProject?: (projectId: string) => void;
  onBulkDeleteProjects?: (projectIds: string[]) => void;
  onRestoreDemoProjects?: () => void;
  onRunAudit: () => void;
  onAbortAudit?: () => void;
  onOpenConfig: (mode: 'edit' | 'create') => void;
  onOpenCloudSync?: () => void;
  onOpenCommandPalette?: () => void;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  cloudConnected?: boolean;
  isRunning: boolean;
  runningCount: number;
  playwrightBridgeAvailable: boolean;
  remoteWorkerConfigured?: boolean;
  workerHealth?: { status: 'online' | 'offline' | 'checking'; latencyMs?: number };
}

export function Header({
  projects,
  selectedProjectId,
  onSelectProject,
  onDeleteProject,
  onBulkDeleteProjects,
  onRestoreDemoProjects,
  onRunAudit,
  onAbortAudit,
  onOpenConfig,
  onOpenCloudSync,
  onOpenCommandPalette,
  theme = 'dark',
  onToggleTheme,
  cloudConnected = false,
  isRunning,
  runningCount,
  playwrightBridgeAvailable,
  remoteWorkerConfigured = false,
  workerHealth,
}: HeaderProps) {
  const [manageOpen, setManageOpen] = useState(false);
  const manageContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!manageOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (manageContainerRef.current && !manageContainerRef.current.contains(e.target as Node)) {
        setManageOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setManageOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [manageOpen]);

  const demoIds = useMemo(
    () => projects.filter((p) => Boolean(p.mockTargetId)).map((p) => p.id),
    [projects]
  );

  const duplicateIds = useMemo(() => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const p of projects) {
      const normalized = p.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
      if (seen.has(normalized)) {
        dupes.push(p.id);
      } else {
        seen.add(normalized);
      }
    }
    return dupes;
  }, [projects]);

  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? projects[0];
  return (
    <header className="sticky top-0 z-30 border-b border-forge-border bg-forge-surface">
      <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
        {/* Left: Brand + Live Engine Telemetry */}
        <div className="flex items-center gap-3">
          <AppLink
            to="/"
            title={`${BRAND.name} Home`}
            className="flex items-center gap-2 rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-forge-accent"
            >
              <rect
                x="3"
                y="3"
                width="18"
                height="18"
                rx="2"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path d="M12 1v5M12 18v5M1 12h5M18 12h5" stroke="currentColor" strokeWidth="1.5" />
              <rect x="9.5" y="9.5" width="5" height="5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <h1 className="font-display text-[17px] font-semibold tracking-tight text-forge-ink">
              {BRAND.name}
            </h1>
          </AppLink>
          <div className="flex flex-wrap items-center gap-3">
            <span className="hidden font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-forge-muted md:inline-block">
              Early Access
            </span>
            <span
              className="hidden items-center gap-1.5 font-mono text-[11px] text-forge-muted xl:inline-flex"
              title="Execution runtime engine"
            >
              <span
                className={`h-1.5 w-1.5 ${
                  workerHealth?.status === 'offline'
                    ? 'bg-rose-500'
                    : playwrightBridgeAvailable ||
                        workerHealth?.status === 'online' ||
                        remoteWorkerConfigured
                      ? 'bg-emerald-500'
                      : 'bg-sky-500'
                }`}
              />
              <span>
                {playwrightBridgeAvailable
                  ? 'Local Chromium Bridge'
                  : remoteWorkerConfigured
                    ? workerHealth?.status === 'online' &&
                      typeof workerHealth.latencyMs === 'number'
                      ? `Worker Online (${workerHealth.latencyMs}ms)`
                      : workerHealth?.status === 'offline'
                        ? 'Remote Worker Unreachable'
                        : 'Remote Playwright Worker'
                    : 'Browser Sandbox Engine'}
              </span>
            </span>
            {runningCount > 0 && (
              <span className="badge-running">
                <Activity className="h-3 w-3 animate-pulse" />
                <span className="tabular-metrics font-mono">{runningCount} running</span>
              </span>
            )}
          </div>
        </div>

        {/* Right: Target Workspace Switcher & Primary Actions */}
        <div className="flex w-full flex-wrap items-center justify-end gap-2 lg:w-auto">
          <div
            ref={manageContainerRef}
            className="relative flex w-full items-center rounded-[2px] border border-forge-border bg-forge-bg p-0.5 sm:w-auto"
          >
            <label className="sr-only" htmlFor="project-switcher">
              Select Target Project
            </label>
            <select
              id="project-switcher"
              value={selectedProject?.id ?? ''}
              disabled={projects.length === 0}
              onChange={(e) => onSelectProject(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-[2px] bg-transparent px-2 text-xs font-medium text-forge-ink outline-none disabled:text-forge-muted sm:w-[200px] sm:flex-initial lg:w-[220px]"
            >
              {projects.length === 0 ? (
                <option value="" className="bg-forge-surface text-forge-muted">
                  No targets configured
                </option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id} className="bg-forge-surface text-forge-ink">
                    {p.name} ({p.baseUrl})
                  </option>
                ))
              )}
            </select>

            {onDeleteProject && selectedProject && (
              <button
                type="button"
                onClick={() => onDeleteProject(selectedProject.id)}
                aria-label={`Remove selected target ${selectedProject.name}`}
                title={`Remove ${selectedProject.name}`}
                className="btn-press inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[3px] text-forge-muted hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            {(onDeleteProject || onBulkDeleteProjects) && (
              <button
                type="button"
                onClick={() => setManageOpen((prev) => !prev)}
                aria-expanded={manageOpen}
                aria-haspopup="dialog"
                aria-label="Manage target URLs"
                title="Manage and bulk-remove target URLs"
                className={`btn-press inline-flex h-7 shrink-0 items-center gap-1 rounded-[3px] px-2 text-xs font-medium ${
                  manageOpen
                    ? 'bg-forge-elevated text-forge-ink'
                    : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-ink'
                }`}
              >
                <span className="hidden xl:inline">Manage</span>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            <div className="mx-0.5 h-4 w-px bg-forge-border" />

            <button
              type="button"
              onClick={() => onOpenConfig(selectedProject ? 'edit' : 'create')}
              disabled={!selectedProject}
              className="btn-press inline-flex h-7 shrink-0 items-center gap-1 rounded-[3px] px-2 text-xs font-medium text-forge-muted hover:bg-forge-elevated hover:text-forge-ink disabled:cursor-not-allowed disabled:opacity-45"
              title="Configure selected target project"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Configure</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenConfig('create')}
              className="btn-press inline-flex h-7 shrink-0 items-center gap-1 rounded-[3px] px-2 text-xs font-medium text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
              title="Add new target application"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">New Target</span>
            </button>

            {manageOpen && (
              <div
                role="dialog"
                aria-label="Manage target URLs"
                className="panel-surface absolute left-0 top-full z-40 mt-1.5 w-full overflow-hidden border border-forge-border bg-forge-surface sm:left-auto sm:right-0 sm:w-[400px]"
              >
                <div className="flex items-center justify-between border-b border-forge-border px-3 py-2">
                  <div>
                    <p className="text-xs font-semibold text-forge-ink">
                      Target URLs (<span className="tabular-metrics">{projects.length}</span>)
                    </p>
                    <p className="text-[11px] text-forge-muted">
                      Remove individual URLs, duplicates, or demo targets
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setManageOpen(false)}
                    aria-label="Close target manager"
                    className="rounded-[3px] p-1 text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {(duplicateIds.length > 0 || demoIds.length > 0 || onRestoreDemoProjects) && (
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-forge-border bg-forge-bg px-3 py-2">
                    {duplicateIds.length > 0 && onBulkDeleteProjects && (
                      <button
                        type="button"
                        onClick={() => onBulkDeleteProjects(duplicateIds)}
                        className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] border border-amber-700/35 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Remove Duplicates ({duplicateIds.length})</span>
                      </button>
                    )}
                    {demoIds.length > 0 && onBulkDeleteProjects && (
                      <button
                        type="button"
                        onClick={() => onBulkDeleteProjects(demoIds)}
                        className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] border border-rose-700/35 bg-rose-500/10 px-2 text-[11px] font-medium text-rose-800 hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Clear Demo URLs ({demoIds.length})</span>
                      </button>
                    )}
                    {onRestoreDemoProjects && demoIds.length === 0 && (
                      <button
                        type="button"
                        onClick={onRestoreDemoProjects}
                        className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] border border-forge-border bg-forge-surface px-2 text-[11px] font-medium text-forge-muted hover:text-forge-ink"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Restore Demo URLs</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="max-h-72 divide-y divide-forge-border overflow-y-auto">
                  {projects.length === 0 ? (
                    <div className="px-3 py-5 text-center text-xs text-forge-muted">
                      No saved URLs. Click <strong>New Target</strong> to add a staging or preview
                      URL.
                    </div>
                  ) : (
                    projects.map((p) => {
                      const active = p.id === selectedProject?.id;
                      return (
                        <div
                          key={p.id}
                          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                            active ? 'bg-forge-elevated/70' : 'hover:bg-forge-elevated/40'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(p.id);
                              setManageOpen(false);
                            }}
                            className="min-w-0 flex-1 text-left outline-none focus-visible:underline"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-forge-ink">{p.name}</span>
                              {p.mockTargetId && (
                                <span className="shrink-0 rounded-[2px] border border-forge-border bg-forge-bg px-1 py-0.5 font-mono text-[9px] uppercase text-forge-muted">
                                  Demo
                                </span>
                              )}
                            </div>
                            <p className="truncate font-mono text-[11px] text-forge-muted">
                              {p.baseUrl}
                            </p>
                          </button>

                          {onDeleteProject && (
                            <button
                              type="button"
                              onClick={() => onDeleteProject(p.id)}
                              aria-label={`Remove ${p.name} (${p.baseUrl})`}
                              title={`Remove ${p.baseUrl}`}
                              className="btn-press inline-flex h-7 shrink-0 items-center gap-1 rounded-[3px] border border-rose-700/30 bg-rose-500/10 px-2 text-[11px] font-medium text-rose-800 hover:bg-rose-500/20 dark:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Open command palette"
              title="Command Palette (Ctrl/Cmd + K)"
              className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
            >
              <Command className="h-3.5 w-3.5" />
              <kbd className="hidden rounded-[2px] border border-forge-border bg-forge-bg px-1 py-0.5 font-mono text-[10px] text-forge-muted md:inline">
                K
              </kbd>
            </button>
          )}

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="btn-press inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {onOpenCloudSync && (
            <button
              type="button"
              onClick={onOpenCloudSync}
              className={`btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border px-2.5 text-xs font-medium ${
                cloudConnected
                  ? 'border-emerald-700/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink'
              }`}
              title="Workspace sync, privacy, and data retention controls"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">{cloudConnected ? 'Synced' : 'Sync & Data'}</span>
            </button>
          )}

          <div className="mx-0.5 hidden h-5 w-px bg-forge-border sm:block" aria-hidden="true" />

          {isRunning && onAbortAudit ? (
            <button
              type="button"
              onClick={onAbortAudit}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-rose-700/50 bg-rose-700 px-3.5 text-xs font-semibold text-white hover:bg-rose-600"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Abort</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunAudit}
              disabled={isRunning || !selectedProject}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{isRunning ? 'Running...' : 'Run Audit'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
