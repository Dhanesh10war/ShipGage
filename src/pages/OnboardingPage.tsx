import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, Download, Play, ShieldCheck } from 'lucide-react';
import { AppShell } from '../components/app/AppShell';
import {
  generateQaforgeWorkflowYaml,
  type CiFailThreshold,
  type CiTriggerType,
} from '../lib/ciYaml';
import { isFeatureEnabled } from '../lib/featureFlags';
import { loadProjects, saveProjects } from '../storage/persistence';
import { navigate } from '../router';
import type { Project } from '../types';

export function OnboardingPage() {
  const deploymentsEnabled = isFeatureEnabled('FF_DEPLOYMENTS');
  const totalSteps = deploymentsEnabled ? 4 : 3;
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [projectName, setProjectName] = useState('Staging Web App');
  const [baseUrl, setBaseUrl] = useState('https://staging.example.com');
  const [guardrailsEnabled, setGuardrailsEnabled] = useState(true);
  const [remoteWorkerUrl, setRemoteWorkerUrl] = useState('');
  const [ciTrigger, setCiTrigger] = useState<CiTriggerType>('deployment_status');
  const [ciFailThreshold, setCiFailThreshold] = useState<CiFailThreshold>('any_verified');
  const [ciApiKeySecret, setCiApiKeySecret] = useState('QAFORGE_API_KEY');
  const [ciWorkerUrlSecret, setCiWorkerUrlSecret] = useState('QAFORGE_WORKER_URL');
  const [ciCookieSecret, setCiCookieSecret] = useState('QAFORGE_STORAGE_STATE');
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generatedWorkflowYaml = useMemo(
    () =>
      generateQaforgeWorkflowYaml({
        trigger: ciTrigger,
        baseUrl,
        failThreshold: ciFailThreshold,
        apiKeySecretName: ciApiKeySecret,
        workerUrlSecretName: ciWorkerUrlSecret,
        authCookieSecretName: ciCookieSecret,
      }),
    [ciTrigger, baseUrl, ciFailThreshold, ciApiKeySecret, ciWorkerUrlSecret, ciCookieSecret]
  );

  const handleCopyYaml = async () => {
    try {
      await navigator.clipboard.writeText(generatedWorkflowYaml);
      setCopiedYaml(true);
      setTimeout(() => setCopiedYaml(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const handleDownloadYaml = () => {
    const blob = new Blob([generatedWorkflowYaml], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'qaforge.yml';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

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
              <p className="tabular-metrics font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
                Step {step} of {totalSteps}
              </p>
              <h1 className="mt-1 text-xl font-bold tracking-tight text-forge-ink">
                {step === 1
                  ? 'Configure Target Workspace'
                  : step === 2
                    ? 'Execution Worker & Safety'
                    : step === 3 && deploymentsEnabled
                      ? 'Connect CI'
                      : 'Run Your First 2/2 Replay Audit'}
              </h1>
            </div>
            <div className="flex items-center gap-1.5">
              {(deploymentsEnabled ? [1, 2, 3, 4] : [1, 2, 3]).map((n) => (
                <span
                  key={n}
                  className={`h-1.5 w-7 rounded-[2px] ${
                    n <= step ? 'bg-forge-accent' : 'bg-forge-border'
                  }`}
                />
              ))}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-[4px] border border-rose-700/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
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
                  className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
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
                  className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>

              <label className="panel-inset flex items-center justify-between gap-3 p-3.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-forge-accent" />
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
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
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
                  placeholder="https://shipgage-worker.fly.dev (leave blank for Browser Sandbox)"
                  className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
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
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border px-3 font-medium text-forge-ink"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {deploymentsEnabled && step === 3 && (
            <div className="mt-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="ci-trigger" className="mb-1.5 block font-medium text-forge-ink">
                    GitHub Trigger
                  </label>
                  <select
                    id="ci-trigger"
                    value={ciTrigger}
                    onChange={(e) => setCiTrigger(e.target.value as CiTriggerType)}
                    className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  >
                    <option value="deployment_status">
                      deployment_status (Preview / Prod URL)
                    </option>
                    <option value="pull_request">pull_request (Explicit Base URL)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="ci-threshold" className="mb-1.5 block font-medium text-forge-ink">
                    Fail Threshold
                  </label>
                  <select
                    id="ci-threshold"
                    value={ciFailThreshold}
                    onChange={(e) => setCiFailThreshold(e.target.value as CiFailThreshold)}
                    className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  >
                    <option value="any_verified">Fail on any verified defect</option>
                    <option value="critical_only">Fail on critical defects only</option>
                  </select>
                </div>
              </div>

              {ciTrigger === 'pull_request' && (
                <div>
                  <label htmlFor="ci-base-url" className="mb-1.5 block font-medium text-forge-ink">
                    Pull Request Target Base URL
                  </label>
                  <input
                    id="ci-base-url"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="ci-secret-key"
                    className="mb-1 block font-medium text-forge-muted"
                  >
                    API Key Secret
                  </label>
                  <input
                    id="ci-secret-key"
                    type="text"
                    value={ciApiKeySecret}
                    onChange={(e) => setCiApiKeySecret(e.target.value)}
                    className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 font-mono text-[11px] text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
                <div>
                  <label
                    htmlFor="ci-secret-worker"
                    className="mb-1 block font-medium text-forge-muted"
                  >
                    Worker URL Secret
                  </label>
                  <input
                    id="ci-secret-worker"
                    type="text"
                    value={ciWorkerUrlSecret}
                    onChange={(e) => setCiWorkerUrlSecret(e.target.value)}
                    className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 font-mono text-[11px] text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
                <div>
                  <label
                    htmlFor="ci-secret-cookie"
                    className="mb-1 block font-medium text-forge-muted"
                  >
                    Auth State Secret
                  </label>
                  <input
                    id="ci-secret-cookie"
                    type="text"
                    value={ciCookieSecret}
                    onChange={(e) => setCiCookieSecret(e.target.value)}
                    className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 font-mono text-[11px] text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
              </div>

              <div className="code-surface space-y-2 rounded-[4px] border border-forge-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-slate-300">
                    .github/workflows/qaforge.yml
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyYaml}
                      className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] border border-slate-700 bg-slate-800 px-2.5 text-[11px] font-medium text-slate-100 hover:border-forge-accent"
                    >
                      {copiedYaml ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedYaml ? 'Copied YAML' : 'Copy YAML'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadYaml}
                      className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] bg-forge-accent px-2.5 text-[11px] font-semibold text-white hover:brightness-110"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download .github/workflows/qaforge.yml</span>
                    </button>
                  </div>
                </div>
                <pre className="max-h-48 overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-100">
                  {generatedWorkflowYaml}
                </pre>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border px-3 font-medium text-forge-ink"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {step === (deploymentsEnabled ? 4 : 3) && (
            <div className="mt-5 space-y-4 text-xs">
              <div className="panel-inset space-y-1.5 p-4">
                <p className="inline-flex items-center gap-1.5 font-semibold text-forge-ink">
                  <span className="h-2 w-2 bg-forge-passed" />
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
                  className="btn-press inline-flex h-10 items-center justify-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink hover:border-forge-accent"
                >
                  <Play className="h-3.5 w-3.5 text-forge-accent" />
                  <span>Launch Checkout 500 Sandbox</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFinishAndLaunch()}
                  className="btn-press inline-flex h-10 items-center justify-center gap-1.5 rounded-[4px] bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  <span>Save Target &amp; Open Workbench</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex justify-start pt-1">
                <button
                  type="button"
                  onClick={() => setStep(deploymentsEnabled ? 3 : 2)}
                  className="text-forge-muted hover:text-forge-ink"
                >
                  &larr; Back to {deploymentsEnabled ? 'Connect CI' : 'Worker Config'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
