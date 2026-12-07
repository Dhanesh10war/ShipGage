import { useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Play, ShieldCheck } from 'lucide-react';
import { AppShell } from '../components/app/AppShell';
import { loadProjects, saveProjects } from '../storage/persistence';
import { navigate } from '../router';
import type { Project } from '../types';

export function OnboardingPage() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [projectName, setProjectName] = useState('Staging Web App');
  const [baseUrl, setBaseUrl] = useState('https://staging.example.com');
  const [guardrailsEnabled, setGuardrailsEnabled] = useState(true);
  const [remoteWorkerUrl, setRemoteWorkerUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleStep1Next = () => {
    setError(null);
    if (!projectName.trim()) {
      setError('Workspace / Target name is required.');
      return;
    }
    try {
      new URL(baseUrl.trim());
    } catch {
      setError('Enter a valid https:// or http:// Target Base URL.');
      return;
    }
    setStep(2);
  };

  const handleFinishAndLaunch = (scenarioId?: string) => {
    if (scenarioId) {
      navigate(`/dashboard?scenario=${scenarioId}`);
      return;
    }
    const parsed = new URL(baseUrl.trim());
    const newProj: Project = {
      id: `proj-onboard-${Date.now()}`,
      name: projectName.trim(),
      baseUrl: parsed.toString().replace(/\/$/, ''),
      allowedDomains: [parsed.hostname.toLowerCase()],
      destructiveActionsBlocked: guardrailsEnabled,
      remoteWorkerUrl: remoteWorkerUrl.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    const existing = loadProjects();
    saveProjects([newProj, ...existing]);
    navigate('/dashboard');
  };

  return (
    <AppShell currentPath="/onboarding">
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <div className="panel-surface p-6 sm:p-8">
          <div className="flex items-center justify-between border-b border-forge-border pb-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
                Step {step} of 3
              </p>
              <h1 className="mt-1 text-xl font-bold tracking-tight text-forge-ink">
                {step === 1
                  ? 'Configure Target Workspace'
                  : step === 2
                    ? 'Execution Worker & Safety'
                    : 'Run Your First 2/2 Replay Audit'}
              </h1>
            </div>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3].map((n) => (
                <span
                  key={n}
                  className={`h-2 w-7 rounded-full ${
                    n <= step ? 'bg-forge-accent' : 'bg-forge-border'
                  }`}
                />
              ))}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200"
            >
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="mt-5 space-y-4 text-xs">
              <div>
                <label htmlFor="ob-name" className="mb-1.5 block font-medium text-forge-ink">
                  Target Name
                </label>
                <input
                  id="ob-name"
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>

              <div>
                <label htmlFor="ob-url" className="mb-1.5 block font-medium text-forge-ink">
                  Target Staging URL
                </label>
                <input
                  id="ob-url"
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>

              <label className="panel-inset flex items-center justify-between gap-3 p-3.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  <span className="font-medium text-forge-ink">
                    Enforce Safe-Action Guardrails (blocks Delete/Drop buttons)
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={guardrailsEnabled}
                  onChange={(e) => setGuardrailsEnabled(e.target.checked)}
                  className="h-4 w-4 accent-sky-600"
                />
              </label>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={handleStep1Next}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="mt-5 space-y-4 text-xs">
              <div>
                <label htmlFor="ob-worker" className="mb-1.5 block font-medium text-forge-ink">
                  Remote Playwright Worker URL (optional)
                </label>
                <input
                  id="ob-worker"
                  type="text"
                  value={remoteWorkerUrl}
                  onChange={(e) => setRemoteWorkerUrl(e.target.value)}
                  placeholder="https://qaforge-worker.fly.dev (leave blank for Browser Sandbox)"
                  className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
                />
                <p className="mt-1.5 text-[11px] text-forge-muted">
                  You can configure AES-GCM-256 auth cookies &amp; 2FA TOTP secrets anytime inside
                  the Workbench Project modal.
                </p>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border px-3 font-medium text-forge-ink"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="mt-5 space-y-4 text-xs">
              <div className="panel-inset space-y-1.5 p-4">
                <p className="inline-flex items-center gap-1.5 font-semibold text-forge-ink">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  <span>Ready to Verify</span>
                </p>
                <p className="text-forge-muted">
                  Target: <strong className="text-forge-ink">{projectName}</strong> (
                  <code className="font-mono">{baseUrl}</code>)
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => handleFinishAndLaunch('proj-mock-network-500')}
                  className="btn-press inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink hover:border-forge-accent"
                >
                  <Play className="h-3.5 w-3.5 text-forge-accent" />
                  <span>Launch Checkout 500 Sandbox</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFinishAndLaunch()}
                  className="btn-press inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  <span>Save Target &amp; Open Workbench</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex justify-start pt-1">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-forge-muted hover:text-forge-ink"
                >
                  &larr; Back to Worker Config
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
