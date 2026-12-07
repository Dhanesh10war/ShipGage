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
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-forge-border bg-forge-surface/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-forge-border bg-forge-elevated text-forge-accent">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="h-5 w-5"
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
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-forge-ink">QAForge</h1>
              <span className="rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-forge-muted">
                Verification Bench
              </span>
              <span className="hidden rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-700 sm:inline-block dark:text-amber-300">
                Early Access Demo
              </span>
            </div>
            <p className="hidden text-xs text-forge-muted sm:block">
              2x Replay-Verified Bug Catcher &amp; Semantic Playwright Synthesizer
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden items-center gap-1.5 rounded-md border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-forge-muted lg:flex">
            <span
              className={`h-2 w-2 rounded-full ${
                playwrightBridgeAvailable || remoteWorkerConfigured
                  ? 'bg-emerald-500'
                  : 'bg-sky-500'
              }`}
            />
            <span>
              {playwrightBridgeAvailable
                ? 'Local Chromium Bridge'
                : remoteWorkerConfigured
                  ? 'Remote Playwright Worker'
                  : 'Browser Sandbox Engine'}
            </span>
          </div>

          <div className="hidden items-center gap-1.5 rounded-md border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs sm:flex">
            <Activity
              className={`h-3.5 w-3.5 ${
                runningCount > 0 ? 'animate-pulse text-forge-accent' : 'text-forge-muted'
              }`}
            />
            <span className="tabular-metrics text-forge-muted">
              Active: <strong className="font-mono text-forge-ink">{runningCount}</strong>
            </span>
          </div>

          <label className="sr-only" htmlFor="project-switcher">
            Select Target Project
          </label>
          <select
            id="project-switcher"
            value={selectedProjectId}
            onChange={(e) => onSelectProject(e.target.value)}
            className="h-9 max-w-[240px] rounded-md border border-forge-border bg-forge-bg px-2.5 text-xs font-medium text-forge-ink outline-none transition focus:border-forge-accent sm:max-w-[300px] sm:text-sm"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.baseUrl})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onOpenConfig('edit')}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
            title="Configure selected target project"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Configure</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenConfig('create')}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
            title="Add new target application"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New Target</span>
          </button>

          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Open command palette"
              title="Command Palette (Ctrl/Cmd + K)"
              className="inline-flex h-9 items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
            >
              <Command className="h-3.5 w-3.5" />
              <span className="hidden font-mono text-[11px] text-forge-muted md:inline">K</span>
            </button>
          )}

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-forge-border bg-forge-elevated text-forge-ink transition hover:border-forge-accent"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          )}

          {onOpenCloudSync && (
            <button
              type="button"
              onClick={onOpenCloudSync}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
                cloudConnected
                  ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-forge-border bg-forge-elevated text-forge-ink hover:border-forge-accent'
              }`}
              title="Workspace sync, privacy, and data retention controls"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{cloudConnected ? 'Synced' : 'Sync & Data'}</span>
            </button>
          )}

          {isRunning && onAbortAudit ? (
            <button
              type="button"
              onClick={onAbortAudit}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rose-600/40 bg-rose-600 px-3.5 text-xs font-semibold text-white transition hover:bg-rose-500"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Abort</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRunAudit}
              disabled={isRunning}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-forge-accent px-3.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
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
