import { useState } from 'react';
import { CopyPlus, KeyRound, Lock, ShieldAlert, Trash2, Unlock, X } from 'lucide-react';
import { DESTRUCTIVE_ACTION_KEYWORDS } from '../engine/a11yParser';
import {
  decryptStorageState,
  encryptStorageState,
  getOrCreateDeviceVaultSecret,
  getSessionVaultPassphrase,
  parseStorageState,
  SAMPLE_STORAGE_STATE_JSON,
  setSessionVaultPassphrase,
} from '../engine/authInjector';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import type { EncryptedStoragePayload, Project } from '../types';

interface ProjectConfigModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialProject?: Project;
  onClose: () => void;
  onSave: (project: Project) => void;
  onDelete?: (projectId: string) => void;
  onDuplicate?: (project: Project) => void;
}

export function ProjectConfigModal({
  isOpen,
  mode,
  initialProject,
  onClose,
  onSave,
  onDelete,
  onDuplicate,
}: ProjectConfigModalProps) {
  const editingProject = mode === 'edit' ? initialProject : undefined;
  const [name, setName] = useState(editingProject?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(editingProject?.baseUrl ?? 'https://staging.app.com');
  const [allowedDomainsText, setAllowedDomainsText] = useState(
    editingProject ? editingProject.allowedDomains.join(', ') : 'staging.app.com'
  );
  const [destructiveBlocked, setDestructiveBlocked] = useState(
    editingProject?.destructiveActionsBlocked ?? true
  );
  const [storageStateJson, setStorageStateJson] = useState(editingProject?.storageStateJson ?? '');
  const [vaultPassphrase, setVaultPassphrase] = useState(getSessionVaultPassphrase() ?? '');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [isLocked, setIsLocked] = useState(Boolean(editingProject?.storageStateLocked));
  const [githubRepo, setGithubRepo] = useState(editingProject?.githubRepo ?? '');
  const [slackWebhookUrl, setSlackWebhookUrl] = useState(editingProject?.slackWebhookUrl ?? '');
  const [remoteWorkerUrl, setRemoteWorkerUrl] = useState(editingProject?.remoteWorkerUrl ?? '');
  const [loginUrl, setLoginUrl] = useState(editingProject?.autoLogin?.loginUrl ?? '');
  const [loginUsername, setLoginUsername] = useState(editingProject?.autoLogin?.username ?? '');
  const [loginPassword, setLoginPassword] = useState(editingProject?.autoLogin?.password ?? '');
  const [totpSecret, setTotpSecret] = useState(editingProject?.autoLogin?.totpSecret ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const dialogRef = useModalAccessibility(isOpen, onClose);

  if (!isOpen) return null;

  const parsedAuth = parseStorageState(storageStateJson, baseUrl);

  const handleUnlockStoredCredentials = async () => {
    if (!editingProject?.encryptedStorageState) return;
    if (!unlockPassphrase.trim()) {
      setFormError('Enter your vault passphrase to unlock stored credentials.');
      return;
    }
    try {
      const decrypted = await decryptStorageState(
        editingProject.encryptedStorageState,
        unlockPassphrase.trim()
      );
      setSessionVaultPassphrase(unlockPassphrase.trim());
      setVaultPassphrase(unlockPassphrase.trim());
      setStorageStateJson(decrypted);
      setIsLocked(false);
      setFormError(null);
    } catch {
      setFormError('Incorrect vault passphrase: unable to decrypt storage state.');
    }
  };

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

    let encryptedStorageState: EncryptedStoragePayload | undefined;
    if (storageStateJson.trim()) {
      const trimmedPass = vaultPassphrase.trim();
      if (trimmedPass) {
        setSessionVaultPassphrase(trimmedPass);
        encryptedStorageState = await encryptStorageState(
          storageStateJson,
          trimmedPass,
          'passphrase'
        );
      } else {
        const deviceSecret = await getOrCreateDeviceVaultSecret();
        encryptedStorageState = await encryptStorageState(
          storageStateJson,
          deviceSecret,
          'device-vault'
        );
      }
    } else if (isLocked && editingProject?.encryptedStorageState) {
      encryptedStorageState = editingProject.encryptedStorageState;
    }

    const savedProject: Project = {
      id: mode === 'edit' && initialProject ? initialProject.id : `proj-${Date.now()}`,
      name: name.trim(),
      baseUrl: normalizedUrl.toString().replace(/\/$/, ''),
      allowedDomains,
      destructiveActionsBlocked: destructiveBlocked,
      storageStateJson: storageStateJson.trim() || undefined,
      encryptedStorageState,
      storageStateLocked: isLocked && !storageStateJson.trim(),
      githubRepo: githubRepo.trim() || undefined,
      slackWebhookUrl: slackWebhookUrl.trim() || undefined,
      remoteWorkerUrl: remoteWorkerUrl.trim() || undefined,
      autoLogin:
        loginUrl.trim() && loginUsername.trim() && loginPassword
          ? {
              loginUrl: loginUrl.trim(),
              username: loginUsername.trim(),
              password: loginPassword,
              totpSecret: totpSecret.trim() || undefined,
            }
          : undefined,
      mockTargetId: mode === 'edit' ? initialProject?.mockTargetId : undefined,
      createdAt:
        mode === 'edit' && initialProject ? initialProject.createdAt : new Date().toISOString(),
    };

    onSave(savedProject);
    onClose();
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-config-title"
    >
      <div className="modal-panel-enter panel-surface w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-4">
          <div>
            <h2 id="project-config-title" className="text-base font-semibold text-forge-ink">
              {mode === 'edit' ? 'Configure Target Project' : 'Add New Target Application'}
            </h2>
            <p className="text-xs text-forge-muted">
              Define domain whitelist bounds, safe-action guardrails, and pre-auth storage state
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close configuration modal"
            className="rounded-[3px] p-1.5 text-forge-muted transition hover:bg-forge-elevated hover:text-forge-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="max-h-[80vh] space-y-4 overflow-y-auto p-5 text-xs"
        >
          {formError && (
            <div className="rounded-[4px] border border-rose-700/40 bg-rose-500/10 px-3 py-2 text-rose-800 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cfg-project-name" className="mb-1.5 block font-medium text-forge-ink">
                Project Name
              </label>
              <input
                id="cfg-project-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Staging Web Portal"
                className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>

            <div>
              <label htmlFor="cfg-base-url" className="mb-1.5 block font-medium text-forge-ink">
                Target Base URL
              </label>
              <input
                id="cfg-base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://staging.app.com"
                className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="cfg-allowed-domains"
              className="mb-1.5 block font-medium text-forge-ink"
            >
              Domain Whitelist Bounds (comma-separated hostnames)
            </label>
            <input
              id="cfg-allowed-domains"
              type="text"
              value={allowedDomainsText}
              onChange={(e) => setAllowedDomainsText(e.target.value)}
              placeholder="staging.app.com, auth.staging.app.com"
              className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
            />
            <p className="mt-1 text-[11px] text-forge-muted">
              Hard crawler boundary: prevents navigating outside staging domains or clicking
              external links.
            </p>
          </div>

          <div className="rounded-[4px] border border-forge-border bg-forge-bg p-3.5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div>
                  <span className="font-semibold text-forge-ink">
                    Destructive Actions Guardrail (Safe-Action Boundary Gate)
                  </span>
                  <p className="mt-0.5 text-[11px] text-forge-muted">
                    Blocks clicks on elements containing:{' '}
                    <span className="font-mono text-forge-ink">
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
                className="mt-1 h-4 w-4 accent-sky-600"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="cfg-storage-state"
                className="flex items-center gap-1.5 font-medium text-forge-ink"
              >
                <KeyRound className="h-3.5 w-3.5 text-forge-accent" />
                Storage State / Auth Cookie Injector (JSON)
              </label>
              <button
                type="button"
                onClick={() => setStorageStateJson(SAMPLE_STORAGE_STATE_JSON)}
                className="text-[11px] font-medium text-forge-accent underline"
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
              className="w-full rounded-[4px] border border-forge-border bg-forge-bg p-3 font-mono text-[11px] text-forge-ink placeholder:text-forge-muted outline-none focus:border-forge-accent"
            />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {parsedAuth.valid ? (
                <span className="text-emerald-700 dark:text-emerald-400">
                  Valid Storage State · {parsedAuth.cookieCount} cookie(s) ·{' '}
                  {parsedAuth.localStorageKeyCount} localStorage key(s)
                </span>
              ) : (
                <span className="text-rose-700 dark:text-rose-400">{parsedAuth.error}</span>
              )}
              <span className="inline-flex items-center gap-1 text-forge-muted">
                <Lock className="h-3 w-3" />
                AES-GCM-256 encrypted at rest (no plaintext in localStorage)
              </span>
            </div>

            {isLocked && (
              <div className="mt-3 rounded-[4px] border border-amber-700/35 bg-amber-500/10 p-3">
                <p className="font-medium text-amber-800 dark:text-amber-200">
                  Encrypted Storage State is locked. Enter your vault passphrase to view or edit:
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    type="password"
                    value={unlockPassphrase}
                    onChange={(e) => setUnlockPassphrase(e.target.value)}
                    placeholder="Enter vault passphrase..."
                    aria-label="Unlock vault passphrase"
                    className="h-8 flex-1 rounded-[4px] border border-forge-border bg-forge-bg px-3 text-xs text-forge-ink outline-none focus:border-forge-accent"
                  />
                  <button
                    type="button"
                    onClick={handleUnlockStoredCredentials}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-amber-500 px-3 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    <span>Unlock</span>
                  </button>
                </div>
              </div>
            )}

            <div className="mt-3">
              <label
                htmlFor="cfg-vault-passphrase"
                className="mb-1.5 block font-medium text-forge-ink"
              >
                Vault Passphrase (optional: leave blank for per-device IndexedDB key)
              </label>
              <input
                id="cfg-vault-passphrase"
                type="password"
                value={vaultPassphrase}
                onChange={(e) => setVaultPassphrase(e.target.value)}
                placeholder="Optional passphrase to protect stored auth cookies/JWTs"
                className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="cfg-github-repo" className="mb-1.5 block font-medium text-forge-ink">
                GitHub Repository (optional)
              </label>
              <input
                id="cfg-github-repo"
                type="text"
                value={githubRepo}
                onChange={(e) => setGithubRepo(e.target.value)}
                placeholder="your-org/web-app"
                className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>

            <div>
              <label
                htmlFor="cfg-slack-webhook"
                className="mb-1.5 block font-medium text-forge-ink"
              >
                Slack / Discord Webhook URL (optional)
              </label>
              <input
                id="cfg-slack-webhook"
                type="text"
                value={slackWebhookUrl}
                onChange={(e) => setSlackWebhookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
                className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
              />
            </div>
          </div>

          <div>
            <label htmlFor="cfg-remote-worker" className="mb-1.5 block font-medium text-forge-ink">
              Remote Playwright Worker URL (optional: for external URLs in static deployments)
            </label>
            <input
              id="cfg-remote-worker"
              type="text"
              value={remoteWorkerUrl}
              onChange={(e) => setRemoteWorkerUrl(e.target.value)}
              placeholder="https://shipgage-worker.fly.dev"
              className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
            />
          </div>

          <details className="rounded-[4px] border border-forge-border bg-forge-bg p-3">
            <summary className="cursor-pointer font-medium text-forge-ink">
              Managed Auto-Login + 2FA TOTP Credentials (optional)
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="cfg-login-url" className="mb-1 block font-medium text-forge-ink">
                  Login Page URL
                </label>
                <input
                  id="cfg-login-url"
                  type="url"
                  value={loginUrl}
                  onChange={(e) => setLoginUrl(e.target.value)}
                  placeholder="https://staging.app.com/login"
                  className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 text-xs text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>
              <div>
                <label htmlFor="cfg-login-user" className="mb-1 block font-medium text-forge-ink">
                  Test Account Email / Username
                </label>
                <input
                  id="cfg-login-user"
                  type="text"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                  placeholder="qa-bot@yourapp.com"
                  className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 text-xs text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>
              <div>
                <label htmlFor="cfg-login-pass" className="mb-1 block font-medium text-forge-ink">
                  Test Account Password
                </label>
                <input
                  id="cfg-login-pass"
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter test password"
                  className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 text-xs text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>
              <div>
                <label htmlFor="cfg-login-totp" className="mb-1 block font-medium text-forge-ink">
                  Base32 TOTP 2FA Seed (optional)
                </label>
                <input
                  id="cfg-login-totp"
                  type="password"
                  value={totpSecret}
                  onChange={(e) => setTotpSecret(e.target.value)}
                  placeholder="JBSWY3DPEHPK3PXP"
                  className="h-8 w-full rounded-[4px] border border-forge-border bg-forge-bg px-2.5 font-mono text-xs text-forge-ink outline-none focus:border-forge-accent"
                />
              </div>
            </div>
          </details>

          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-forge-border pt-4">
            <div className="flex items-center gap-2">
              {mode === 'edit' && initialProject && onDuplicate && (
                <button
                  type="button"
                  onClick={() => {
                    onDuplicate({
                      ...initialProject,
                      id: `proj-${Date.now()}`,
                      name: `${initialProject.name} (Copy)`,
                      mockTargetId: undefined,
                      createdAt: new Date().toISOString(),
                    });
                    onClose();
                  }}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
                >
                  <CopyPlus className="h-3.5 w-3.5" />
                  <span>Duplicate</span>
                </button>
              )}
              {mode === 'edit' && initialProject && onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    onDelete(initialProject.id);
                    onClose();
                  }}
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-rose-700/35 bg-rose-500/10 px-3 text-xs font-medium text-rose-800 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Target</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="btn-press h-9 rounded-[4px] border border-forge-border px-4 text-xs font-medium text-forge-muted hover:text-forge-ink"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-press h-9 rounded-[4px] bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
              >
                {mode === 'edit' ? 'Save Configuration' : 'Create Target Project'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
