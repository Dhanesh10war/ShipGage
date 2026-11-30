import { useEffect, useState } from 'react';
import { KeyRound, Lock, ShieldAlert, X } from 'lucide-react';
import {
  DESTRUCTIVE_ACTION_KEYWORDS,
} from '../engine/a11yParser';
import {
  encryptStorageState,
  parseStorageState,
  SAMPLE_STORAGE_STATE_JSON,
} from '../engine/authInjector';
import type { Project } from '../types';

interface ProjectConfigModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialProject?: Project;
  onClose: () => void;
  onSave: (project: Project) => void;
}

export function ProjectConfigModal({
  isOpen,
  mode,
  initialProject,
  onClose,
  onSave,
}: ProjectConfigModalProps) {
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://staging.app.com');
  const [allowedDomainsText, setAllowedDomainsText] = useState('');
  const [destructiveBlocked, setDestructiveBlocked] = useState(true);
  const [storageStateJson, setStorageStateJson] = useState('');
  const [githubRepo, setGithubRepo] = useState('');
  const [slackWebhookUrl, setSlackWebhookUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    if (mode === 'edit' && initialProject) {
      setName(initialProject.name);
      setBaseUrl(initialProject.baseUrl);
      setAllowedDomainsText(initialProject.allowedDomains.join(', '));
      setDestructiveBlocked(initialProject.destructiveActionsBlocked);
      setStorageStateJson(initialProject.storageStateJson ?? '');
      setGithubRepo(initialProject.githubRepo ?? '');
      setSlackWebhookUrl(initialProject.slackWebhookUrl ?? '');
    } else {
      setName('');
      setBaseUrl('https://staging.app.com');
      setAllowedDomainsText('staging.app.com');
      setDestructiveBlocked(true);
      setStorageStateJson('');
      setGithubRepo('');
      setSlackWebhookUrl('');
    }
  }, [isOpen, mode, initialProject]);

  if (!isOpen) return null;

  const parsedAuth = parseStorageState(storageStateJson, baseUrl);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Project name is required.');
      return;
    }

    let normalizedUrl: URL;
    try {
      normalizedUrl = new URL(baseUrl.trim());
    } catch {
      setFormError('Target Base URL must be a valid http(s) URL.');
      return;
    }

    if (!parsedAuth.valid) {
      setFormError(parsedAuth.error || 'Invalid Storage State JSON.');
      return;
    }

    const parsedDomains = allowedDomainsText
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    const allowedDomains =
      parsedDomains.length > 0 ? parsedDomains : [normalizedUrl.hostname.toLowerCase()];

    const encryptedStorageState = storageStateJson.trim()
      ? await encryptStorageState(storageStateJson)
      : undefined;

    const savedProject: Project = {
      id: mode === 'edit' && initialProject ? initialProject.id : `proj-${Date.now()}`,
      name: name.trim(),
      baseUrl: normalizedUrl.toString().replace(/\/$/, ''),
      allowedDomains,
      destructiveActionsBlocked: destructiveBlocked,
      storageStateJson: storageStateJson.trim() || undefined,
      encryptedStorageState,
      githubRepo: githubRepo.trim() || undefined,
      slackWebhookUrl: slackWebhookUrl.trim() || undefined,
      mockTargetId: mode === 'edit' ? initialProject?.mockTargetId : undefined,
      createdAt:
        mode === 'edit' && initialProject ? initialProject.createdAt : new Date().toISOString(),
    };

    onSave(savedProject);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-config-title"
    >
      <div className="panel-surface w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-4">
          <div>
            <h2 id="project-config-title" className="text-base font-semibold text-white">
              {mode === 'edit' ? 'Configure Target Project' : 'Add New Target Application'}
            </h2>
            <p className="text-xs text-slate-400">
              Define domain whitelist bounds, safe-action guardrails, and pre-auth storage state
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close configuration modal"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-forge-elevated hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[80vh] space-y-4 overflow-y-auto p-5 text-xs">
          {formError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cfg-project-name" className="mb-1.5 block font-medium text-slate-300">
                Project Name
              </label>
              <input
                id="cfg-project-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Acme SaaS Staging"
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-slate-100 outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label htmlFor="cfg-base-url" className="mb-1.5 block font-medium text-slate-300">
                Target Base URL
              </label>
              <input
                id="cfg-base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://staging.app.com"
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-slate-100 outline-none focus:border-violet-500"
              />
            </div>
          </div>

          <div>
            <label htmlFor="cfg-allowed-domains" className="mb-1.5 block font-medium text-slate-300">
              Domain Whitelist Bounds (comma-separated hostnames)
            </label>
            <input
              id="cfg-allowed-domains"
              type="text"
              value={allowedDomainsText}
              onChange={(e) => setAllowedDomainsText(e.target.value)}
              placeholder="staging.app.com, auth.staging.app.com"
              className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-slate-100 outline-none focus:border-violet-500"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Hard crawler boundary: prevents navigating outside staging domains or clicking external links.
            </p>
          </div>

          <div className="rounded-xl border border-forge-border bg-forge-bg/70 p-3.5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <span className="font-semibold text-slate-100">
                    Destructive Actions Guardrail (Safe-Action Boundary Gate)
                  </span>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Blocks clicks on elements containing:{' '}
                    <span className="font-mono text-slate-300">
                      {DESTRUCTIVE_ACTION_KEYWORDS.slice(0, 5).join(', ')}
                    </span>
                  </p>
                </div>
              </div>
              <input
                id="cfg-destructive-toggle"
                type="checkbox"
                checked={destructiveBlocked}
                onChange={(e) => setDestructiveBlocked(e.target.checked)}
                aria-label="Enable Destructive Actions Guardrail"
                className="mt-1 h-4 w-4 accent-violet-600"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="cfg-storage-state" className="flex items-center gap-1.5 font-medium text-slate-300">
                <KeyRound className="h-3.5 w-3.5 text-violet-400" />
                Storage State / Auth Cookie Injector (JSON)
              </label>
              <button
                type="button"
                onClick={() => setStorageStateJson(SAMPLE_STORAGE_STATE_JSON)}
                className="text-[11px] font-medium text-violet-400 hover:text-violet-300"
              >
                Insert Sample Storage State
              </button>
            </div>
            <textarea
              id="cfg-storage-state"
              rows={5}
              value={storageStateJson}
              onChange={(e) => setStorageStateJson(e.target.value)}
              placeholder='{"cookies": [...], "origins": [{"origin": "https://staging.app.com", "localStorage": [...]}]}'
              className="w-full rounded-lg border border-forge-border bg-forge-bg p-3 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 outline-none focus:border-violet-500"
            />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {parsedAuth.valid ? (
                <span className="text-emerald-400">
                  Valid Storage State · {parsedAuth.cookieCount} cookie(s) ·{' '}
                  {parsedAuth.localStorageKeyCount} localStorage key(s)
                </span>
              ) : (
                <span className="text-rose-400">{parsedAuth.error}</span>
              )}
              <span className="inline-flex items-center gap-1 text-slate-400">
                <Lock className="h-3 w-3" />
                AES-GCM-256 encrypted at rest
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cfg-github-repo" className="mb-1.5 block font-medium text-slate-300">
                GitHub Repository (optional)
              </label>
              <input
                id="cfg-github-repo"
                type="text"
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
                placeholder="acme-org/web-app"
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-slate-100 outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label htmlFor="cfg-slack-webhook" className="mb-1.5 block font-medium text-slate-300">
                Slack / Discord Webhook URL (optional)
              </label>
              <input
                id="cfg-slack-webhook"
                type="text"
                value={slackWebhookUrl}
                onChange={(e) => setSlackWebhookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
                className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-slate-100 outline-none focus:border-violet-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-forge-border pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-forge-border px-4 text-xs font-medium text-slate-300 transition hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 rounded-lg bg-violet-600 px-4 text-xs font-semibold text-white transition hover:bg-violet-500"
            >
              {mode === 'edit' ? 'Save Configuration' : 'Create Target Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
