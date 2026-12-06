import { useState, type FormEvent } from 'react';
import { Cloud, CloudOff, Database, LogOut, RefreshCw, X } from 'lucide-react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import {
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
  onClose: () => void;
}

export function CloudSyncModal({
  isOpen,
  session,
  projects,
  runs,
  onSessionChange,
  onMergeRemoteProjects,
  onClose,
}: CloudSyncModalProps) {
  const existingConfig = getSupabaseConfig();
  const [supabaseUrl, setSupabaseUrl] = useState(existingConfig?.url ?? '');
  const [anonKey, setAnonKey] = useState(existingConfig?.anonKey ?? '');
  const [email, setEmail] = useState(session?.email ?? '');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState(session?.orgName ?? 'QAForge Team');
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
        if (run.id.startsWith('run-seed-')) continue;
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

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-sync-title"
    >
      <div className="panel-surface w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-violet-400" />
            <h2 id="cloud-sync-title" className="text-base font-semibold text-white">
              Supabase Multi-Tenant Cloud Sync
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud sync modal"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-forge-elevated hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {statusMessage && (
            <div
              className={`rounded-lg border px-3 py-2 ${
                statusMessage.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {session ? (
            <div className="space-y-3 rounded-lg border border-forge-border bg-forge-bg/70 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-emerald-300">
                  <Cloud className="h-4 w-4" />
                  <span className="font-semibold">Connected to Supabase RLS Tenant</span>
                </div>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  {session.orgName}
                </span>
              </div>
              <p className="text-slate-300">
                Account: <strong className="text-white">{session.email}</strong>
              </p>
              <p className="font-mono text-[11px] text-slate-400">Org ID: {session.orgId}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSyncAll}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-violet-600 px-3 font-semibold text-white transition hover:bg-violet-500 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? 'Syncing...' : 'Sync Projects & Runs Now'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 font-medium text-slate-200 transition hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleAuthenticate} className="space-y-3">
              <div className="flex items-center gap-2 text-slate-400">
                <CloudOff className="h-3.5 w-3.5" />
                <span>
                  Running in local persistence mode (`localStorage` + `IndexedDB`). Connect a
                  Supabase project (`supabase/schema.sql`) to enable multi-tenant PostgreSQL sync:
                </span>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-200" htmlFor="sb-url">
                  Supabase Project URL
                </label>
                <input
                  id="sb-url"
                  type="url"
                  value={supabaseUrl}
                  onChange={(e) => setSupabaseUrl(e.target.value)}
                  placeholder="https://xyzcompany.supabase.co"
                  className="w-full rounded-lg border border-forge-border bg-forge-bg px-3 py-2 text-sm text-white outline-none focus:border-violet-500"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-200" htmlFor="sb-key">
                  Supabase Anon Key
                </label>
                <input
                  id="sb-key"
                  type="password"
                  value={anonKey}
                  onChange={(e) => setAnonKey(e.target.value)}
                  placeholder="eyJ..."
                  className="w-full rounded-lg border border-forge-border bg-forge-bg px-3 py-2 text-sm text-white outline-none focus:border-violet-500"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-200" htmlFor="sb-email">
                    Email
                  </label>
                  <input
                    id="sb-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="founder@company.com"
                    className="w-full rounded-lg border border-forge-border bg-forge-bg px-3 py-2 text-sm text-white outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-200" htmlFor="sb-pass">
                    Password
                  </label>
                  <input
                    id="sb-pass"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-lg border border-forge-border bg-forge-bg px-3 py-2 text-sm text-white outline-none focus:border-violet-500"
                  />
                </div>
              </div>

              {mode === 'signup' && (
                <div>
                  <label className="mb-1 block font-medium text-slate-200" htmlFor="sb-org">
                    Organization Name
                  </label>
                  <input
                    id="sb-org"
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    className="w-full rounded-lg border border-forge-border bg-forge-bg px-3 py-2 text-sm text-white outline-none focus:border-violet-500"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMode((m) => (m === 'signin' ? 'signup' : 'signin'))}
                  className="text-violet-300 underline hover:text-violet-200"
                >
                  {mode === 'signin'
                    ? 'Need an account? Create workspace user'
                    : 'Already have an account? Sign in'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-4 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-60"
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
        </div>
      </div>
    </div>
  );
}
