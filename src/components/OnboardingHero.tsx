import { useState, type FormEvent } from 'react';
import { ArrowRight, Play, Server, Terminal } from 'lucide-react';
import type { Project } from '../types';

interface OnboardingHeroProps {
  projects: Project[];
  hasRuns: boolean;
  playwrightBridgeAvailable: boolean;
  remoteWorkerConfigured: boolean;
  isRunning: boolean;
  onRunUrlAudit: (url: string) => void;
  onRunScenarioProject: (projectId: string) => void;
  onOpenWorkerConfig: () => void;
}

const DEMO_SCENARIOS = [
  {
    id: 'proj-mock-network-500',
    label: 'Broken Checkout (HTTP 500)',
    tag: 'Network500',
  },
  {
    id: 'proj-mock-console-crash',
    label: 'Unhandled Crash',
    tag: 'Console',
  },
  {
    id: 'proj-mock-dead-end-cta',
    label: 'Dead-End Review CTA',
    tag: 'DeadEnd',
  },
  {
    id: 'proj-mock-visual-overlap',
    label: 'Mobile Overlap (390px)',
    tag: 'VisualOverlap',
  },
];

export function OnboardingHero({
  projects,
  hasRuns,
  playwrightBridgeAvailable,
  remoteWorkerConfigured,
  isRunning,
  onRunUrlAudit,
  onRunScenarioProject,
  onOpenWorkerConfig,
}: OnboardingHeroProps) {
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const canAuditExternal = playwrightBridgeAvailable || remoteWorkerConfigured;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setUrlError(null);
    const raw = urlInput.trim();
    if (!raw) {
      setUrlError('Enter your staging or preview URL (e.g., https://staging.myapp.com).');
      return;
    }
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      new URL(normalized);
    } catch {
      setUrlError('Invalid URL format. Expected https://your-staging-app.com');
      return;
    }
    onRunUrlAudit(normalized);
  };

  return (
    <section
      aria-label="Quick Audit Launcher"
      className="panel-surface overflow-hidden border-forge-border"
    >
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
              {hasRuns ? 'Quick Target Launch' : 'Step 1 · Catch & Verify Your First Bug in <60s'}
            </p>
            <h2 className="mt-1 text-base font-semibold text-forge-ink">
              {hasRuns
                ? 'Audit another staging URL or interactive regression target'
                : 'Point QAForge at a live staging build — get 2/2 replay proof & a merge-ready Playwright .spec.ts'}
            </h2>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 ${
                canAuditExternal
                  ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-600/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              <span>
                {playwrightBridgeAvailable
                  ? 'Local Chromium Ready'
                  : remoteWorkerConfigured
                    ? 'Remote Worker Connected'
                    : 'Static Demo Mode (External URLs Need Worker)'}
              </span>
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="quick-target-url" className="sr-only">
            Target Staging URL
          </label>
          <input
            id="quick-target-url"
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://staging.yourapp.com"
            className="h-10 flex-1 rounded-md border border-forge-border bg-forge-bg px-3.5 font-mono text-sm text-forge-ink placeholder:text-forge-muted outline-none transition focus:border-forge-accent"
          />
          <button
            type="submit"
            disabled={isRunning}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-forge-accent px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Audit Live URL</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </form>

        {urlError && (
          <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">
            {urlError}
          </p>
        )}

        {!canAuditExternal && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Running as a static bundle without Chromium. Connect a self-hosted{' '}
                <code className="font-mono">worker/server.mjs</code> endpoint or run{' '}
                <code className="font-mono">npm run dev</code> to audit external HTTPS URLs — or
                execute the live interactive sandbox scenarios below right now:
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenWorkerConfig}
              className="shrink-0 rounded border border-amber-600/40 bg-amber-500/20 px-2.5 py-1 font-medium transition hover:bg-amber-500/30"
            >
              Connect Worker
            </button>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-forge-border pt-3.5">
          <span className="text-[11px] font-medium uppercase tracking-wider text-forge-muted">
            Instant Interactive Scenarios:
          </span>
          {DEMO_SCENARIOS.filter((s) => projects.some((p) => p.id === s.id)).map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              disabled={isRunning}
              onClick={() => onRunScenarioProject(scenario.id)}
              className="inline-flex items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent disabled:opacity-50"
            >
              <Play className="h-3 w-3 text-forge-accent" />
              <span>{scenario.label}</span>
              <span className="font-mono text-[10px] text-forge-muted">{scenario.tag}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
