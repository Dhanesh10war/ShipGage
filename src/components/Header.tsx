import {
  Activity,
  Command,
  Moon,
  Play,
  Plus,
  Settings2,
  SlidersHorizontal,
  Square,
  Sun,
} from 'lucide-react';
import { AppLink } from './AppLink';
import type { Project } from '../types';

interface HeaderProps {
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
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
  return (
    <header className="sticky top-0 z-30 border-b border-forge-border bg-forge-surface/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 sm:px-6">
        {/* Left: Brand + Live Engine Telemetry */}
        <div className="flex items-center gap-3">
          <AppLink
            to="/"
            title="QAForge Home"
            className="flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated text-forge-accent shadow-sm">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.75" />
                <path
                  d="M12 2v4M12 18v4M2 12h4M18 12h4"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
                <path
                  d="M9.5 12.2l1.8 1.8 3.6-3.8"
                  stroke="#10b981"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <h1 className="text-[15px] font-bold tracking-tight text-forge-ink">QAForge</h1>
          </AppLink>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-700 md:inline-block dark:text-amber-300">
              Invite Preview
            </span>
            <span
              className="hidden items-center gap-1.5 rounded-md border border-forge-border/80 bg-forge-bg/80 px-2 py-0.5 text-[11px] text-forge-muted xl:inline-flex"
              title="Execution runtime engine"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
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
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                <Activity className="h-3 w-3 animate-pulse" />
                <span className="tabular-metrics font-mono">{runningCount} running</span>
              </span>
            )}
          </div>
        </div>

        {/* Right: Target Workspace Switcher & Primary Actions */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex items-center rounded-lg border border-forge-border bg-forge-bg p-0.5">
            <label className="sr-only" htmlFor="project-switcher">
              Select Target Project
            </label>
            <select
              id="project-switcher"
              value={selectedProjectId}
              onChange={(e) => onSelectProject(e.target.value)}
              className="h-8 max-w-[170px] rounded-md bg-transparent px-2 text-xs font-medium text-forge-ink outline-none sm:max-w-[260px]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id} className="bg-forge-surface text-forge-ink">
                  {p.name} ({p.baseUrl})
                </option>
              ))}
            </select>

            <div className="mx-0.5 h-4 w-px bg-forge-border" />

            <button
              type="button"
              onClick={() => onOpenConfig('edit')}
              className="btn-press inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
              title="Configure selected target project"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Configure</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenConfig('create')}
              className="btn-press inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
              title="Add new target application"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden md:inline">New Target</span>
            </button>
          </div>

          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Open command palette"
              title="Command Palette (Ctrl/Cmd + K)"
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
            >
              <Command className="h-3.5 w-3.5" />
              <kbd className="hidden rounded border border-forge-border bg-forge-bg px-1 py-0.5 font-mono text-[10px] text-forge-muted md:inline">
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
              className="btn-press inline-flex h-9 w-9 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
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
              className={`btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
                cloudConnected
                  ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-forge-border bg-forge-elevated text-forge-ink hover:border-forge-accent/60'
              }`}
              title="Workspace sync, privacy, and data retention controls"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">{cloudConnected ? 'Synced' : 'Sync & Data'}</span>
            </button>
          )}

          {isRunning && onAbortAudit ? (
            <button
              type="button"
              onClick={onAbortAudit}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-rose-500"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Abort</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunAudit}
              disabled={isRunning}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg bg-forge-accent px-3.5 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>{isRunning ? 'Running...' : 'Run Audit'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
