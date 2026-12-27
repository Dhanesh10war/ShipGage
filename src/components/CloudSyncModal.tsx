import { useEffect, useState, type FormEvent } from 'react';
import {
  Cloud,
  CloudOff,
  CreditCard,
  Database,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createBillingCheckoutSession } from '../engine/remoteWorkerClient';
import { BRAND } from '../config/brand';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import { clearAllWorkspaceData } from '../storage/persistence';
import {
  buildSupabaseOAuthUrl,
  clearSupabaseStorage,
  createOrganizationApiKey,
  fetchBillingSummaryFromSupabase,
  fetchOrganizationMembers,
  fetchProjectsFromSupabase,
  getSupabaseConfig,
  inviteOrganizationMember,
  isHostedSupabaseEnvConfigured,
  listOrganizationApiKeys,
  loadEarlyAccessPass,
  revokeOrganizationApiKey,
  saveEarlyAccessPass,
  saveSupabaseConfig,
  saveSupabaseSession,
  signInToSupabase,
  syncProjectToSupabase,
  syncTestRunToSupabase,
  type BillingSummary,
  type OrganizationApiKeySummary,
  type OrganizationMember,
  type SupabaseSession,
} from '../storage/supabaseClient';
import type { Project, TestRun } from '../types';

interface CloudSyncModalProps {
  isOpen: boolean;
  session: SupabaseSession | null;
  projects: Project[];
  runs: TestRun[];
  workerUrl?: string;
  onSessionChange: (session: SupabaseSession | null) => void;
  onMergeRemoteProjects: (remoteProjects: Project[]) => void;
  onClearRuns?: () => void;
  onClose: () => void;
}

type ModalTab = 'sync' | 'team' | 'billing';

export function CloudSyncModal({
  isOpen,
  session,
  projects,
  runs,
  workerUrl,
  onSessionChange,
  onMergeRemoteProjects,
  onClearRuns,
  onClose,
}: CloudSyncModalProps) {
  const hostedEnv = isHostedSupabaseEnvConfigured();
  const stripeBillingEnabled =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_ENABLE_STRIPE_BILLING === 'true';
  const existingConfig = getSupabaseConfig();
  const [activeTab, setActiveTab] = useState<ModalTab>('sync');
  const [earlyAccessPass, setEarlyAccessPass] = useState(() => loadEarlyAccessPass());
  const [supabaseUrl, setSupabaseUrl] = useState(existingConfig?.url ?? '');
  const [anonKey, setAnonKey] = useState(existingConfig?.anonKey ?? '');
  const [email, setEmail] = useState(session?.email ?? '');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState(session?.orgName ?? `${BRAND.name} Team`);
  const [rememberSession, setRememberSession] = useState(false);
  const [showSelfHostFields, setShowSelfHostFields] = useState(false);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [inviteUserId, setInviteUserId] = useState('');
  const [inviteRole, setInviteRole] = useState<'ADMIN' | 'ENGINEER' | 'VIEWER'>('ENGINEER');

  const [apiKeys, setApiKeys] = useState<OrganizationApiKeySummary[]>([]);
  const [newKeyName, setNewKeyName] = useState('GitHub Actions CI');
  const [revealedRawKey, setRevealedRawKey] = useState<string | null>(null);

  const [billing, setBilling] = useState<BillingSummary>({
    planTier: 'starter',
    status: 'active',
    runsUsedCurrentMonth: 0,
    monthlyRunLimit: 150,
  });

  const dialogRef = useModalAccessibility(isOpen, onClose);

  useEffect(() => {
    if (!isOpen || !session) return;
    const cfg = getSupabaseConfig();
    if (!cfg) return;
    let active = true;
    Promise.all([
      fetchOrganizationMembers({ config: cfg, session }),
      listOrganizationApiKeys({ config: cfg, session }),
      fetchBillingSummaryFromSupabase({ config: cfg, session }),
    ])
      .then(([m, k, b]) => {
        if (!active) return;
        setMembers(m);
        setApiKeys(k);
        setBilling(b);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, session]);

  if (!isOpen) return null;

  const resolveEffectiveConfig = () => {
    const cfg = getSupabaseConfig();
    if (cfg) return cfg;
    if (supabaseUrl.trim() && anonKey.trim()) {
      return { url: supabaseUrl.trim().replace(/\/+$/, ''), anonKey: anonKey.trim() };
    }
    return null;
  };

  const handleOAuthStart = (provider: 'github' | 'google') => {
    const cfg = resolveEffectiveConfig();
    if (!cfg) {
      setShowSelfHostFields(true);
      setStatusMessage({
        ok: false,
        text: 'Cloud Workspace env is not configured on this build. Expand self-hosted config below to connect.',
      });
      return;
    }
    saveSupabaseConfig(cfg);
    const url = buildSupabaseOAuthUrl({
      config: cfg,
      provider,
      redirectTo: window.location.origin,
    });
    window.location.assign(url);
  };

  const handleAuthenticate = async (e: FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    const cfg = resolveEffectiveConfig();
    if (!cfg || !email.trim() || !password) {
      if (!cfg) setShowSelfHostFields(true);
      setStatusMessage({
        ok: false,
        text: cfg
          ? 'Email and password are required.'
          : 'Configure a Supabase Project URL & Anon Key (or set VITE_SUPABASE_* env vars).',
      });
      return;
    }

    setBusy(true);
    try {
      saveSupabaseConfig(cfg);
      const nextSession = await signInToSupabase({
        config: cfg,
        email: email.trim(),
        password,
        mode,
        orgName: orgName.trim() || `${BRAND.name} Team`,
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

  const handleCreateApiKey = async () => {
    const cfg = getSupabaseConfig();
    if (!cfg || !session) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      const created = await createOrganizationApiKey({
        config: cfg,
        session,
        name: newKeyName,
      });
      setApiKeys((prev) => [created.summary, ...prev]);
      setRevealedRawKey(created.rawKey);
      setStatusMessage({
        ok: true,
        text: 'Generated SHA-256 hashed CI API key. Copy it now; it will not be shown again.',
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

  const handleRevokeKey = async (keyId: string) => {
    const cfg = getSupabaseConfig();
    if (!cfg || !session) return;
    try {
      await revokeOrganizationApiKey({ config: cfg, session, keyId });
      setApiKeys((prev) => prev.filter((k) => k.id !== keyId));
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleInviteMember = async () => {
    const cfg = getSupabaseConfig();
    if (!cfg || !session || !inviteUserId.trim()) return;
    setBusy(true);
    try {
      await inviteOrganizationMember({
        config: cfg,
        session,
        userId: inviteUserId,
        role: inviteRole,
      });
      const refreshed = await fetchOrganizationMembers({ config: cfg, session });
      setMembers(refreshed);
      setInviteUserId('');
      setStatusMessage({ ok: true, text: `Added ${inviteRole} member to ${session.orgName}.` });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUpgradePlan = async (planTier: 'growth' | 'enterprise') => {
    if (!stripeBillingEnabled) {
      const waitlistUrl = (
        import.meta as unknown as { env?: Record<string, string | undefined> }
      ).env?.VITE_EARLY_ACCESS_WAITLIST_URL?.trim();
      if (waitlistUrl && typeof window !== 'undefined' && /^https?:\/\//i.test(waitlistUrl)) {
        window.open(waitlistUrl, '_blank', 'noopener,noreferrer');
      }
      setStatusMessage({
        ok: true,
        text: `Reserved ${planTier.toUpperCase()} Early Access slot inquiry. Paid Stripe Checkout activates after founding partner validation.`,
      });
      return;
    }

    const effectiveWorker =
      workerUrl?.trim() || (import.meta.env.VITE_QAFORGE_WORKER_URL as string | undefined)?.trim();
    if (!effectiveWorker || !session) {
      setStatusMessage({
        ok: false,
        text: 'Sign into your organization and configure a hosted Worker Control Plane URL to launch Stripe Checkout.',
      });
      return;
    }
    setBusy(true);
    try {
      const checkout = await createBillingCheckoutSession({
        workerUrl: effectiveWorker,
        workerAuthToken: session.accessToken,
        orgId: session.orgId,
        orgEmail: session.email,
        planTier,
        successUrl: `${window.location.origin}?billing=success`,
        cancelUrl: `${window.location.origin}?billing=canceled`,
      });
      if (checkout.url) {
        window.location.assign(checkout.url);
      }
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
    setStatusMessage({ ok: true, text: 'Removed saved cloud credentials & tokens.' });
  };

  const quotaPct = Math.min(
    100,
    Math.round((billing.runsUsedCurrentMonth / Math.max(1, billing.monthlyRunLimit)) * 100)
  );

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-sync-title"
    >
      <div className="modal-panel-enter panel-surface w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-forge-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-forge-accent" />
            <h2 id="cloud-sync-title" className="text-base font-semibold text-forge-ink">
              Workspace Control Plane, Team &amp; Billing
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud sync modal"
            className="rounded-[3px] p-1 text-forge-muted transition hover:bg-forge-elevated hover:text-forge-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex border-b border-forge-border bg-forge-bg px-5 text-xs">
          {(
            [
              { id: 'sync', label: 'Workspace & Privacy', icon: Cloud },
              { id: 'team', label: 'Team & CI API Keys', icon: Users },
              { id: 'billing', label: 'Plan & Billing', icon: CreditCard },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 font-medium transition ${
                  activeTab === tab.id
                    ? 'border-forge-accent text-forge-ink'
                    : 'border-transparent text-forge-muted hover:text-forge-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="max-h-[78vh] space-y-4 overflow-y-auto p-5 text-xs">
          {statusMessage && (
            <div
              className={`rounded-[4px] border px-3 py-2 ${
                statusMessage.ok
                  ? 'border-emerald-700/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'border-rose-700/35 bg-rose-500/10 text-rose-800 dark:text-rose-300'
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {activeTab === 'sync' && (
            <>
              {session ? (
                <div className="space-y-3 rounded-[4px] border border-forge-border bg-forge-bg p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                      <Cloud className="h-4 w-4" />
                      <span className="font-semibold">Connected to {BRAND.name} Cloud Tenant</span>
                    </div>
                    <span className="rounded-[3px] bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-800 dark:text-emerald-300">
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
                      className="inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3 font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                      <span>{busy ? 'Syncing...' : 'Sync Projects & Runs Now'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-medium text-forge-ink transition hover:border-forge-accent"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-forge-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <CloudOff className="h-3.5 w-3.5" />
                      Sign in with GitHub, Google, or workspace credentials to enable team cloud
                      sync &amp; PR merge gates:
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => handleOAuthStart('github')}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink transition hover:border-forge-accent"
                    >
                      <span>Continue with GitHub</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOAuthStart('google')}
                      className="inline-flex h-9 items-center justify-center gap-2 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink transition hover:border-forge-accent"
                    >
                      <span>Continue with Google</span>
                    </button>
                  </div>

                  <form
                    onSubmit={handleAuthenticate}
                    className="space-y-3 border-t border-forge-border pt-3"
                  >
                    {!hostedEnv && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowSelfHostFields((v) => !v)}
                          className="text-forge-accent underline"
                        >
                          {showSelfHostFields
                            ? 'Hide self-hosted Supabase override'
                            : 'Self-hosted Supabase instance? Configure URL & Anon Key'}
                        </button>
                        {showSelfHostFields && (
                          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div>
                              <label
                                className="mb-1 block font-medium text-forge-ink"
                                htmlFor="sb-url"
                              >
                                Supabase Project URL
                              </label>
                              <input
                                id="sb-url"
                                type="url"
                                value={supabaseUrl}
                                onChange={(e) => setSupabaseUrl(e.target.value)}
                                placeholder="https://xyzcompany.supabase.co"
                                className="w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                              />
                            </div>
                            <div>
                              <label
                                className="mb-1 block font-medium text-forge-ink"
                                htmlFor="sb-key"
                              >
                                Supabase Anon Key
                              </label>
                              <input
                                id="sb-key"
                                type="password"
                                value={anonKey}
                                onChange={(e) => setAnonKey(e.target.value)}
                                placeholder="eyJ..."
                                className="w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-medium text-forge-ink" htmlFor="sb-email">
                          Work Email
                        </label>
                        <input
                          id="sb-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="ops@yourcompany.com"
                          className="w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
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
                          placeholder="Enter password"
                          className="w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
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
                          className="w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-sm text-forge-ink outline-none focus:border-forge-accent"
                        />
                      </div>
                    )}

                    <label className="flex items-center gap-2 text-forge-muted">
                      <input
                        type="checkbox"
                        checked={rememberSession}
                        onChange={(e) => setRememberSession(e.target.checked)}
                        className="rounded-[2px] border-forge-border accent-sky-600"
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
                          ? 'Need an account? Create organization'
                          : 'Already have an account? Sign in'}
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                      >
                        <span>
                          {busy
                            ? 'Connecting...'
                            : mode === 'signin'
                              ? 'Sign In'
                              : 'Sign Up & Create Org'}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              <div className="border-t border-forge-border pt-4">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-forge-ink">
                  <Shield className="h-3.5 w-3.5 text-forge-accent" />
                  <span>Privacy &amp; Data Retention Controls</span>
                </div>
                <p className="mb-3 text-forge-muted">
                  Auth states are AES-GCM-256 encrypted before saving, and plaintext credential
                  columns have been eliminated. Purge cached runs, screenshots, and WebM recordings
                  below at any time.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleClearData}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-rose-700/35 bg-rose-500/10 px-3 font-medium text-rose-800 transition hover:bg-rose-500/20 dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear Local Runs &amp; Artifacts</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetCloudConfig}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-medium text-forge-ink transition hover:border-forge-accent"
                  >
                    <span>Forget Cloud Credentials</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {activeTab === 'team' && (
            <div className="space-y-4">
              <div className="rounded-[4px] border border-forge-border bg-forge-bg p-4">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-forge-ink">
                    <KeyRound className="h-3.5 w-3.5 text-forge-accent" />
                    <span>CI Pipeline API Keys</span>
                  </div>
                  <span className="font-mono text-[10px] text-forge-muted">SHA-256 Hashed</span>
                </div>
                <div className="mb-3 flex gap-2">
                  <input
                    type="text"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="Key label (e.g., GitHub Actions)"
                    aria-label="New API key name"
                    className="h-8 flex-1 rounded-[4px] border border-forge-border bg-forge-bg px-2.5 text-xs text-forge-ink outline-none focus:border-forge-accent"
                  />
                  <button
                    type="button"
                    disabled={!session || busy}
                    onClick={handleCreateApiKey}
                    className="inline-flex h-8 items-center gap-1 rounded-[4px] bg-forge-accent px-3 font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create Key</span>
                  </button>
                </div>
                {revealedRawKey && (
                  <div className="mb-3 rounded-[3px] border border-amber-700/40 bg-amber-500/10 p-2 font-mono text-[11px] text-amber-800 dark:text-amber-300">
                    Copy secret now: <strong>{revealedRawKey}</strong>
                  </div>
                )}
                {apiKeys.length === 0 ? (
                  <p className="text-forge-muted">
                    {session
                      ? 'No active CI API keys yet.'
                      : 'Sign in on Workspace & Privacy to mint organization API keys.'}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {apiKeys.map((k) => (
                      <li
                        key={k.id}
                        className="flex items-center justify-between rounded-[3px] border border-forge-border bg-forge-bg px-2.5 py-1.5"
                      >
                        <span>
                          <strong className="text-forge-ink">{k.name}</strong>{' '}
                          <code className="ml-1 font-mono text-forge-muted">{k.keyPrefix}…</code>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.id)}
                          className="text-rose-700 hover:underline dark:text-rose-400"
                        >
                          Revoke
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-[4px] border border-forge-border bg-forge-bg p-4">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-forge-ink">
                  <UserPlus className="h-3.5 w-3.5 text-forge-accent" />
                  <span>Organization Members (RBAC)</span>
                </div>
                <div className="mb-3 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={inviteUserId}
                    onChange={(e) => setInviteUserId(e.target.value)}
                    placeholder="Teammate Supabase User UUID"
                    aria-label="Teammate User UUID"
                    className="h-8 min-w-[200px] flex-1 rounded-[4px] border border-forge-border bg-forge-bg px-2.5 text-xs text-forge-ink outline-none focus:border-forge-accent"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(e.target.value as 'ADMIN' | 'ENGINEER' | 'VIEWER')
                    }
                    aria-label="Member Role"
                    className="h-8 rounded-[4px] border border-forge-border bg-forge-bg px-2 text-xs text-forge-ink"
                  >
                    <option value="ADMIN">ADMIN</option>
                    <option value="ENGINEER">ENGINEER</option>
                    <option value="VIEWER">VIEWER</option>
                  </select>
                  <button
                    type="button"
                    disabled={!session || busy || !inviteUserId.trim()}
                    onClick={handleInviteMember}
                    className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-medium text-forge-ink transition hover:border-forge-accent disabled:opacity-50"
                  >
                    <span>Add Member</span>
                  </button>
                </div>
                {members.length === 0 ? (
                  <p className="text-forge-muted">
                    {session ? '1 active owner seat in workspace.' : 'Sign in to view team roster.'}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {members.map((m) => (
                      <li
                        key={m.id}
                        className="flex items-center justify-between rounded border border-forge-border bg-forge-bg px-2.5 py-1.5 font-mono text-[11px]"
                      >
                        <span className="truncate text-forge-ink">{m.userId}</span>
                        <span className="rounded bg-forge-elevated px-1.5 py-0.5 text-forge-muted">
                          {m.role}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {activeTab === 'billing' && (
            <div className="space-y-4">
              {!stripeBillingEnabled && (
                <div className="rounded-[4px] border border-amber-700/35 bg-amber-500/10 p-3.5 text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">
                    Limited Early Access Preview · Self-Serve Billing Paused
                  </p>
                  <p className="mt-1 text-[11px] opacity-90">
                    {BRAND.name} is launching as an invite-only preview first. Enter an Early Access
                    Invite Code below for remote Playwright worker access; Stripe Checkout will
                    activate once founding partners validate production value.
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <input
                      type="password"
                      value={earlyAccessPass}
                      onChange={(e) => setEarlyAccessPass(e.target.value)}
                      placeholder="Enter Early Access Invite Code..."
                      aria-label="Early Access Invite Code"
                      className="h-8 min-w-[200px] flex-1 rounded-[4px] border border-forge-border bg-forge-bg px-2.5 font-mono text-xs text-forge-ink outline-none focus:border-forge-accent"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        saveEarlyAccessPass(earlyAccessPass);
                        setStatusMessage({
                          ok: true,
                          text: earlyAccessPass.trim()
                            ? 'Early Access invite code saved for this browser session.'
                            : 'Cleared Early Access invite code.',
                        });
                      }}
                      className="inline-flex h-8 items-center rounded-[4px] bg-forge-accent px-3 font-semibold text-white transition hover:opacity-90"
                    >
                      Save Access Code
                    </button>
                  </div>
                </div>
              )}

              <div className="rounded-[4px] border border-forge-border bg-forge-bg p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-forge-muted">
                      Active Subscription Tier
                    </p>
                    <p className="mt-0.5 text-sm font-bold capitalize text-forge-ink">
                      {billing.planTier} Plan ({billing.status})
                    </p>
                  </div>
                  <span className="tabular-metrics font-mono text-xs font-semibold text-forge-ink">
                    {billing.runsUsedCurrentMonth} / {billing.monthlyRunLimit} audits
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-[2px] bg-forge-border">
                  <div
                    className="h-full bg-forge-accent transition-all"
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
              </div>

              <div className="divide-y divide-forge-border rounded-[4px] border border-forge-border bg-forge-bg">
                <div className="flex items-center justify-between gap-3 p-3.5">
                  <div>
                    <p className="font-semibold text-forge-ink">
                      Starter <span className="ml-1 font-mono text-forge-muted">$0/mo</span>
                    </p>
                    <p className="mt-0.5 text-forge-muted">150 audits/mo · 1 concurrent runner</p>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    {billing.planTier === 'starter' ? 'Current Tier' : 'Included'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 p-3.5">
                  <div>
                    <p className="font-semibold text-forge-ink">
                      Growth <span className="ml-1 font-mono text-forge-ink">$199/mo</span>
                    </p>
                    <p className="mt-0.5 text-forge-muted">
                      2,000 audits/mo · 4x parallel workers · PR Check Runs
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUpgradePlan('growth')}
                    className="h-8 shrink-0 rounded-[4px] bg-forge-accent px-3 font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                  >
                    {stripeBillingEnabled ? 'Upgrade to Growth' : 'Request Founding Access'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 p-3.5">
                  <div>
                    <p className="font-semibold text-forge-ink">
                      Enterprise <span className="ml-1 font-mono text-forge-ink">$999/mo</span>
                    </p>
                    <p className="mt-0.5 text-forge-muted">
                      25,000 audits/mo · 16x pool · Audit logs &amp; RBAC
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUpgradePlan('enterprise')}
                    className="h-8 shrink-0 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink transition hover:border-forge-accent disabled:opacity-60"
                  >
                    {stripeBillingEnabled ? 'Upgrade to Enterprise' : 'Request Pilot Slot'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
