import { useState, type FormEvent } from 'react';
import { Cloud, CloudOff, Database, LogOut, RefreshCw, Shield, Trash2, X } from 'lucide-react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import { clearAllWorkspaceData } from '../storage/persistence';
import {
  clearSupabaseStorage,
  fetchProjectsFromSupabase,
  getSupabaseConfig,
  saveSupabaseConfig,
  saveSupabaseSession,
  signInToSupabase,
  syncProjectToSupabase,
  syncTestRunToSupabase,
  type SupabaseSession,
} from '../storage/supabaseClient';
import type { Project, TestRun } from '../types';

interface CloudSyncModalProps {
  isOpen: boolean;
  session: SupabaseSession | null;
  projects: Project[];
  runs: TestRun[];
  onSessionChange: (session: SupabaseSession | null) => void;
  onMergeRemoteProjects: (remoteProjects: Project[]) => void;
  onClearRuns?: () => void;
  onClose: () => void;
}

export function CloudSyncModal({
  isOpen,
  session,
  projects,
  runs,
  onSessionChange,
  onMergeRemoteProjects,
  onClearRuns,
  onClose,
}: CloudSyncModalProps) {
  const existingConfig = getSupabaseConfig();
  const [supabaseUrl, setSupabaseUrl] = useState(existingConfig?.url ?? '');
  const [anonKey, setAnonKey] = useState(existingConfig?.anonKey ?? '');
  const [email, setEmail] = useState(session?.email ?? '');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState(session?.orgName ?? 'QAForge Team');
  const [rememberSession, setRememberSession] = useState(false);
  const [showSelfHostFields, setShowSelfHostFields] = useState(!existingConfig);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dialogRef = useModalAccessibility(isOpen, onClose);

  if (!isOpen) return null;

  const handleAuthenticate = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    if (!supabaseUrl.trim() || !anonKey.trim() || !email.trim() || !password) {
      setStatusMessage({
        ok: false,
        text: 'Supabase URL, Anon Key, email, and password are required.',
      });
      return;
    }

    setBusy(true);
    try {
      const cfg = { url: supabaseUrl.trim().replace(/\/+$/, ''), anonKey: anonKey.trim() };
      saveSupabaseConfig(cfg);
      const nextSession = await signInToSupabase({
        config: cfg,
        email: email.trim(),
        password,
        mode,
        orgName: orgName.trim() || 'QAForge Team',
      });
      saveSupabaseSession(nextSession, { rememberAcrossRestarts: rememberSession });
      onSessionChange(nextSession);
      setPassword('');
      setStatusMessage({
        ok: true,
        text: `Signed in as ${nextSession.email} (${nextSession.orgName})`,
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAll = async () => {
    const cfg = getSupabaseConfig();
    if (!cfg || !session) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      for (const proj of projects) {
        if (proj.mockTargetId) continue;
        await syncProjectToSupabase({ config: cfg, session, project: proj });
      }
      for (const run of runs.slice(0, 10)) {
        await syncTestRunToSupabase({ config: cfg, session, run });
      }
      const remoteProjects = await fetchProjectsFromSupabase({ config: cfg, session });
      onMergeRemoteProjects(remoteProjects);
      setStatusMessage({
        ok: true,
        text: `Synced workspace with Supabase (${remoteProjects.length} remote project(s)).`,
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = () => {
    saveSupabaseSession(null);
    onSessionChange(null);
    setStatusMessage({ ok: true, text: 'Signed out of cloud sync session.' });
  };

  const handleClearData = async () => {
    await clearAllWorkspaceData({ keepProjects: true });
    onClearRuns?.();
    setStatusMessage({
      ok: true,
      text: 'Cleared local run history, IndexedDB screenshots/WebM replays, and analytics.',
    });
  };

  const handleResetCloudConfig = () => {
    clearSupabaseStorage();
    onSessionChange(null);
    setSupabaseUrl('');
    setAnonKey('');
    setStatusMessage({ ok: true, text: 'Removed saved Supabase credentials & tokens.' });
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-sync-title"
    >
      <div className="panel-surface w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-forge-accent" />
            <h2 id="cloud-sync-title" className="text-base font-semibold text-forge-ink">
              Workspace Sync, Privacy &amp; Data Retention
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud sync modal"
            className="rounded-md p-1 text-forge-muted transition hover:bg-forge-elevated hover:text-forge-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[82vh] space-y-4 overflow-y-auto p-5 text-xs">
          {statusMessage && (
            <div
              className={`rounded-md border px-3 py-2 ${
                statusMessage.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {session ? (
            <div className="space-y-3 rounded-lg border border-forge-border bg-forge-bg/70 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <Cloud className="h-4 w-4" />
                  <span className="font-semibold">Connected to Supabase RLS Tenant</span>
                </div>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                  {session.orgName}
                </span>
              </div>
              <p className="text-forge-muted">
                Account: <strong className="text-forge-ink">{session.email}</strong>
              </p>
              <p className="font-mono text-[11px] text-forge-muted">Org ID: {session.orgId}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSyncAll}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-forge-accent px-3 font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? 'Syncing...' : 'Sync Projects & Runs Now'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-3 font-medium text-forge-ink transition hover:border-forge-accent"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleAuthenticate} className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-forge-muted">
                <span className="inline-flex items-center gap-1.5">
                  <CloudOff className="h-3.5 w-3.5" />
                  Local mode (`localStorage` + `IndexedDB`). Optional Supabase sync:
                </span>
                {existingConfig && (
                  <button
                    type="button"
                    onClick={() => setShowSelfHostFields((v) => !v)}
                    className="text-forge-accent underline"
                  >
                    {showSelfHostFields ? 'Hide endpoint' : 'Edit endpoint'}
                  </button>
                )}
              </div>

              {showSelfHostFields && (
                <>
                  <div>
                    <label className="mb-1 block font-medium text-forge-ink" htmlFor="sb-url">
                      Supabase Project URL
                    </label>
                    <input
                      id="sb-url"
                      type="url"
                      value={supabaseUrl}
                      onChange={(e) => setSupabaseUrl(e.target.value)}
                      placeholder="https://xyzcompany.supabase.co"
                      className="w-full rounded-md border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-forge-ink" htmlFor="sb-key">
                      Supabase Anon Key
                    </label>
                    <input
                      id="sb-key"
                      type="password"
                      value={anonKey}
                      onChange={(e) => setAnonKey(e.target.value)}
                      placeholder="eyJ..."
                      className="w-full rounded-md border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                    />
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-forge-ink" htmlFor="sb-email">
                    Email
                  </label>
                  <input
                    id="sb-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="founder@company.com"
                    className="w-full rounded-md border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-forge-ink" htmlFor="sb-pass">
                    Password
                  </label>
                  <input
                    id="sb-pass"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-md border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
              </div>

              {mode === 'signup' && (
                <div>
                  <label className="mb-1 block font-medium text-forge-ink" htmlFor="sb-org">
                    Organization Name
                  </label>
                  <input
                    id="sb-org"
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    className="w-full rounded-md border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-forge-muted">
                <input
                  type="checkbox"
                  checked={rememberSession}
                  onChange={(e) => setRememberSession(e.target.checked)}
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>
                  Remember session token across tab restarts (unchecked = sessionStorage only)
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setMode((m) => (m === 'signin' ? 'signup' : 'signin'))}
                  className="text-forge-accent underline"
                >
                  {mode === 'signin'
                    ? 'Need an account? Create workspace user'
                    : 'Already have an account? Sign in'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-forge-accent px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                >
                  <span>
                    {busy
                      ? 'Connecting...'
                      : mode === 'signin'
                        ? 'Connect & Sign In'
                        : 'Sign Up & Create Org'}
                  </span>
                </button>
              </div>
            </form>
          )}

          <div className="border-t border-forge-border pt-4">
            <div className="mb-2 flex items-center gap-1.5 font-semibold text-forge-ink">
              <Shield className="h-3.5 w-3.5 text-forge-accent" />
              <span>Privacy &amp; Data Retention Controls</span>
            </div>
            <p className="mb-3 text-forge-muted">
              Storage states are AES-GCM-256 encrypted before saving. You can purge cached runs,
              screenshots, and WebM recordings from this browser at any time.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleClearData}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 font-medium text-rose-700 transition hover:bg-rose-500/20 dark:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear Local Runs &amp; Artifacts</span>
              </button>
              <button
                type="button"
                onClick={handleResetCloudConfig}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-forge-border bg-forge-elevated px-3 font-medium text-forge-ink transition hover:border-forge-accent"
              >
                <span>Forget Cloud Credentials</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
