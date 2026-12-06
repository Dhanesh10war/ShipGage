import { Activity, Cloud, Play, Plus, Settings2, ShieldCheck } from 'lucide-react';
import type { Project } from '../types';

interface HeaderProps {
  projects: Project[];
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onRunAudit: () => void;
  onOpenConfig: (mode: 'edit' | 'create') => void;
  onOpenCloudSync?: () => void;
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
  onOpenConfig,
  onOpenCloudSync,
  cloudConnected = false,
  isRunning,
  runningCount,
  playwrightBridgeAvailable,
  remoteWorkerConfigured = false,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-forge-border bg-forge-surface/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-lg shadow-violet-600/25">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white">QAForge</h1>
              <span className="rounded-md border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-violet-300">
                v1.0 MVP
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Autonomous Web QA &amp; Playwright Regression Synthesizer
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="hidden items-center gap-1.5 rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-300 md:flex">
            <span
              className={`h-2 w-2 rounded-full ${
                playwrightBridgeAvailable || remoteWorkerConfigured
                  ? 'bg-emerald-400'
                  : 'bg-sky-400'
              }`}
            />
            <span>
              {playwrightBridgeAvailable
                ? 'Playwright Chromium Bridge'
                : remoteWorkerConfigured
                  ? 'Remote Playwright Worker'
                  : 'Browser Sandbox Engine'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs">
            <Activity
              className={`h-3.5 w-3.5 ${
                runningCount > 0 ? 'animate-pulse text-violet-400' : 'text-slate-400'
              }`}
            />
            <span className="text-slate-300">
              Live Runs: <strong className="font-mono text-white">{runningCount}</strong>
            </span>
          </div>

          <label className="sr-only" htmlFor="project-switcher">
            Select Target Project
          </label>
          <select
            id="project-switcher"
            value={selectedProjectId}
            onChange={(e) => onSelectProject(e.target.value)}
            className="h-9 rounded-lg border border-forge-border bg-forge-bg px-3 text-sm text-slate-100 outline-none transition focus:border-violet-500"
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
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
            title="Configure selected target project"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Configure</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenConfig('create')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
            title="Add new target application"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Target</span>
          </button>

          {onOpenCloudSync && (
            <button
              type="button"
              onClick={onOpenCloudSync}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                cloudConnected
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                  : 'border-forge-border bg-forge-elevated text-slate-200 hover:border-slate-500 hover:text-white'
              }`}
              title="Configure Supabase Auth & multi-tenant cloud sync"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>{cloudConnected ? 'Cloud Synced' : 'Cloud Sync'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onRunAudit}
            disabled={isRunning}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white shadow-md shadow-violet-600/25 transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>{isRunning ? 'Running Audit...' : 'Run Audit'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
