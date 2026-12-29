import { useState, type FormEvent } from 'react';
import { ArrowRight, Play, Server, Terminal } from 'lucide-react';
import { BRAND } from '../config/brand';
import type { Project } from '../types';

interface OnboardingHeroProps {
  projects: Project[];
  hasRuns: boolean;
  playwrightBridgeAvailable: boolean;
  remoteWorkerConfigured: boolean;
  workerHealth?: { status: 'online' | 'offline' | 'checking'; latencyMs?: number };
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
  workerHealth,
  isRunning,
  onRunUrlAudit,
  onRunScenarioProject,
  onOpenWorkerConfig,
}: OnboardingHeroProps) {
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const workerReachable = remoteWorkerConfigured && workerHealth?.status !== 'offline';
  const canAuditExternal = playwrightBridgeAvailable || workerReachable;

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
      <section aria-label="Quick Audit Launcher" className="panel-surface">
        <div className="px-4 py-3 sm:px-5">
          <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="quick-target-url" className="sr-only">
              Target Staging URL
            </label>
            <div className="relative min-w-0 flex-1">
              <input
                id="quick-target-url"
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://staging.yourapp.com"
                className="h-9 w-full rounded-none border border-forge-border bg-forge-bg px-3 font-mono text-xs text-forge-ink placeholder:text-forge-muted outline-none transition-colors focus:border-forge-accent"
              />
            </div>
            <button
              type="submit"
              disabled={isRunning}
              className="btn-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-none bg-forge-accent px-4 font-mono text-[11px] font-light uppercase tracking-[0.08em] text-white hover:brightness-110 active:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>Audit Live URL</span>
            </button>
          </form>

          {urlError && (
            <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-400">
              {urlError}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-forge-border bg-forge-bg px-4 py-2 sm:px-5">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
            Scenarios:
          </span>
          {visibleScenarios.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              disabled={isRunning}
              onClick={() => onRunScenarioProject(scenario.id)}
              className="btn-press inline-flex h-8 items-center gap-1 rounded-none border border-forge-border bg-forge-surface px-2.5 text-[11px] font-medium text-forge-ink hover:border-forge-accent disabled:opacity-50"
            >
              <Play className="h-2.5 w-2.5 text-forge-accent" />
              <span>{scenario.label}</span>
            </button>
          ))}
          {!canAuditExternal && (
            <button
              type="button"
              onClick={onOpenWorkerConfig}
              className="btn-press inline-flex h-8 items-center gap-1 rounded-none border border-amber-700/35 bg-amber-500/10 px-2.5 text-[11px] font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
            >
              <Server className="h-3 w-3" />
              <span>Connect Worker</span>
            </button>
          )}
        </div>
      </section>
    );
  }

  // Focused First-Run Onboarding Canvas
  return (
    <section
      aria-label="Quick Audit Launcher"
      className="border border-forge-border bg-forge-surface"
    >
      <div className="p-6 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border pb-3">
          <div className="ledger-kicker">
            <span className="h-2 w-2 bg-forge-passed" />
            <span>2x Replay-Verified Assertions · Chromium &amp; DOM Runner</span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-medium ${
              canAuditExternal && workerHealth?.status !== 'checking'
                ? 'text-emerald-800 dark:text-emerald-300'
                : workerHealth?.status === 'offline'
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-amber-800 dark:text-amber-300'
            }`}
          >
            <Server className="h-3 w-3" />
            <span>
              {playwrightBridgeAvailable
                ? 'Local Chromium Ready'
                : remoteWorkerConfigured
                  ? workerHealth?.status === 'online'
                    ? typeof workerHealth.latencyMs === 'number'
                      ? `Worker Online (${workerHealth.latencyMs}ms)`
                      : 'Remote Worker Connected'
                    : workerHealth?.status === 'offline'
                      ? 'Remote Worker Unreachable'
                      : workerHealth?.status === 'checking'
                        ? 'Checking Remote Worker...'
                        : 'Remote Worker Connected'
                  : 'Local Sandbox Mode (Remote Worker Offline)'}
            </span>
          </span>
        </div>

        <div className="mt-5 max-w-3xl">
          <h2 className="font-display text-xl font-semibold tracking-[-0.015em] text-forge-ink sm:text-2xl sm:leading-[1.2]">
            Point {BRAND.name} at a live staging build to catch regressions and export a verified{' '}
            <code className="font-mono text-[0.9em] text-forge-accent">.spec.ts</code>
          </h2>
          <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-forge-muted">
            Every candidate defect is replayed across 2 isolated contexts, diagnosed with probable
            root cause, and compiled into a self-healing Playwright regression test.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <label htmlFor="quick-target-url" className="sr-only">
            Target Staging URL
          </label>
          <input
            id="quick-target-url"
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://staging.yourapp.com"
            className="h-11 flex-1 rounded-none border border-forge-border bg-forge-bg px-3.5 font-mono text-sm text-forge-ink placeholder:text-forge-muted outline-none transition-colors focus:border-forge-accent"
          />
          <button
            type="submit"
            disabled={isRunning}
            className="btn-press inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-none bg-forge-accent px-6 font-mono text-[11px] font-light uppercase tracking-[0.08em] text-white hover:brightness-110 active:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Audit Live URL</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {urlError && (
          <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-400">
            {urlError}
          </p>
        )}

        {!canAuditExternal && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-amber-700/35 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Running without a remote Chromium worker. Run{' '}
                <code className="font-mono">
                  npx {BRAND.cliBin} --url https://staging.yourapp.com
                </code>{' '}
                in your terminal or connect a self-hosted{' '}
                <code className="font-mono">worker/server.mjs</code> endpoint to audit external
                HTTPS URLs, or test one of the sandbox fixtures below:
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenWorkerConfig}
              className="btn-press shrink-0 border-b border-amber-700/60 pb-0.5 font-mono text-[11px] font-semibold hover:border-forge-accent"
            >
              Connect Worker
            </button>
          </div>
        )}
      </div>

      {/* Flush 4-cell failing fixture bar (zero floating mini-cards) */}
      <div className="border-t border-forge-border">
        <p className="border-b border-forge-border bg-forge-bg px-6 py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-forge-muted sm:px-7">
          Or evaluate immediately against a local failing fixture
        </p>
        <div className="grid grid-cols-1 divide-y divide-forge-border sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
          {visibleScenarios.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              disabled={isRunning}
              onClick={() => onRunScenarioProject(scenario.id)}
              className="group flex items-center justify-between gap-2 bg-forge-bg px-4 py-3 text-left hover:bg-forge-elevated disabled:opacity-50"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-forge-ink">
                  <Play className="h-2.5 w-2.5 shrink-0 text-forge-accent transition-transform group-hover:translate-x-0.5" />
                  <span className="truncate">{scenario.label}</span>
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-forge-muted">{scenario.tag}</p>
              </div>
              <ArrowRight className="h-3 w-3 shrink-0 text-forge-muted group-hover:text-forge-accent" />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
