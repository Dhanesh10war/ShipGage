import { useState, type FormEvent } from 'react';
import { ArrowRight, Play, Server, ShieldCheck, Sparkles, Terminal } from 'lucide-react';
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

  const visibleScenarios = DEMO_SCENARIOS.filter((s) => projects.some((p) => p.id === s.id));

  // Compact Quick-Launch Command Strip once user already has audit runs
  if (hasRuns) {
    return (
      <section aria-label="Quick Audit Launcher" className="panel-surface px-4 py-3 sm:px-5">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-2 sm:flex-row">
            <label htmlFor="quick-target-url" className="sr-only">
              Target Staging URL
            </label>
            <div className="relative flex-1">
              <input
                id="quick-target-url"
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://staging.yourapp.com — launch an instant audit"
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-xs text-forge-ink placeholder:text-forge-muted outline-none transition-colors focus:border-forge-accent"
              />
            </div>
            <button
              type="submit"
              disabled={isRunning}
              className="btn-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-forge-accent px-3.5 text-xs font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>Audit Live URL</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
              Scenarios:
            </span>
            {visibleScenarios.map((scenario) => (
              <button
                key={scenario.id}
                type="button"
                disabled={isRunning}
                onClick={() => onRunScenarioProject(scenario.id)}
                className="btn-press inline-flex h-8 items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2 text-[11px] font-medium text-forge-ink hover:border-forge-accent/70 disabled:opacity-50"
              >
                <Play className="h-2.5 w-2.5 text-forge-accent" />
                <span>{scenario.label}</span>
              </button>
            ))}
            {!canAuditExternal && (
              <button
                type="button"
                onClick={onOpenWorkerConfig}
                className="btn-press inline-flex h-8 items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <Server className="h-3 w-3" />
                <span>Connect Worker</span>
              </button>
            )}
          </div>
        </div>
        {urlError && (
          <p role="alert" className="mt-2 text-xs text-rose-600 dark:text-rose-400">
            {urlError}
          </p>
        )}
      </section>
    );
  }

  // Focused First-Run Onboarding Canvas
  return (
    <section
      aria-label="Quick Audit Launcher"
      className="panel-surface relative overflow-hidden border-forge-border"
    >
      <div className="bg-gradient-to-b from-sky-500/[0.06] via-transparent to-transparent p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              <Sparkles className="h-3 w-3" />
              <span>Autonomous Verification · Zero-Flake 2/2 Replay Gate</span>
            </div>
            <h2 className="mt-2.5 text-lg font-bold tracking-tight text-forge-ink sm:text-xl">
              Point QAForge at a live staging build — catch real bugs &amp; export a verified{' '}
              <code className="font-mono text-forge-accent">.spec.ts</code>
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-forge-muted sm:text-sm">
              Every candidate defect is replayed across 2 isolated contexts, diagnosed with probable
              root cause, and compiled into a self-healing Playwright regression test.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium ${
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

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="quick-target-url" className="sr-only">
            Target Staging URL
          </label>
          <input
            id="quick-target-url"
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://staging.yourapp.com"
            className="h-11 flex-1 rounded-lg border border-forge-border bg-forge-bg px-3.5 font-mono text-sm text-forge-ink placeholder:text-forge-muted outline-none transition-colors focus:border-forge-accent"
          />
          <button
            type="submit"
            disabled={isRunning}
            className="btn-press inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-forge-accent px-5 text-xs font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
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
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Running as a static bundle without Chromium. Connect a self-hosted{' '}
                <code className="font-mono">worker/server.mjs</code> endpoint or run{' '}
                <code className="font-mono">npm run dev</code> to audit external HTTPS URLs — or run
                any interactive bug sandbox below right now:
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenWorkerConfig}
              className="btn-press shrink-0 rounded-md border border-amber-600/40 bg-amber-500/20 px-2.5 py-1 font-medium hover:bg-amber-500/30"
            >
              Connect Worker
            </button>
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 gap-2.5 border-t border-forge-border/80 pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {visibleScenarios.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              disabled={isRunning}
              onClick={() => onRunScenarioProject(scenario.id)}
              className="btn-press group flex items-center justify-between gap-2 rounded-lg border border-forge-border bg-forge-elevated/80 px-3.5 py-2.5 text-left hover:border-forge-accent/70 hover:bg-forge-elevated disabled:opacity-50"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-forge-ink">
                  <Play className="h-3 w-3 shrink-0 text-forge-accent transition-transform group-hover:translate-x-0.5" />
                  <span className="truncate">{scenario.label}</span>
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-forge-muted">{scenario.tag}</p>
              </div>
              <ShieldCheck className="h-4 w-4 shrink-0 text-forge-muted/60 group-hover:text-forge-accent" />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
