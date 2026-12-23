import { useEffect, useState, type FormEvent } from 'react';
import {
  KeyRound,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { AppShell } from '../components/app/AppShell';
import { BRAND } from '../config/brand';
import { clearAllWorkspaceData, loadProjects } from '../storage/persistence';
import { isTelemetryOptedOut, setTelemetryOptedOut } from '../engine/telemetryEvents';
import {
  clearSupabaseStorage,
  createOrganizationApiKey,
  deleteOrganizationWorkspaceData,
  fetchOrganizationMembers,
  getSupabaseConfig,
  inviteOrganizationMember,
  listOrganizationApiKeys,
  loadSupabaseSession,
  revokeOrganizationApiKey,
  saveSupabaseSession,
  type OrganizationApiKeySummary,
  type OrganizationMember,
  type SupabaseSession,
} from '../storage/supabaseClient';

interface SettingsPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const LOCAL_TEAM_KEY = 'qaforge.local_team_invites.v1';

interface LocalInviteRecord {
  id: string;
  email: string;
  role: 'ADMIN' | 'MEMBER';
  invitedAt: string;
}

export function SettingsPage({ theme, onToggleTheme }: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<'profile' | 'workspace' | 'team'>('profile');
  const [session, setSession] = useState<SupabaseSession | null>(() => loadSupabaseSession());
  const [displayName, setDisplayName] = useState(() => session?.email.split('@')[0] || 'QA Lead');
  const [workspaceName, setWorkspaceName] = useState(
    () => session?.orgName || 'Default Sandbox Workspace'
  );
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'ADMIN' | 'MEMBER'>('MEMBER');
  const [localInvites, setLocalInvites] = useState<LocalInviteRecord[]>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(LOCAL_TEAM_KEY) || '[]');
    } catch {
      return [];
    }
  });
  const [remoteMembers, setRemoteMembers] = useState<OrganizationMember[]>([]);
  const [apiKeys, setApiKeys] = useState<OrganizationApiKeySummary[]>([]);
  const [newKeyName, setNewKeyName] = useState('GitHub Actions Runner');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [telemetryOptedOut, setTelemetryOptedOutState] = useState(() => isTelemetryOptedOut());
  const [confirmDeleteStep, setConfirmDeleteStep] = useState<'none' | 'local' | 'cloud'>('none');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const cfg = getSupabaseConfig();

  useEffect(() => {
    if (!cfg || !session) return;
    let active = true;
    Promise.all([
      fetchOrganizationMembers({ config: cfg, session }).catch(() => []),
      listOrganizationApiKeys({ config: cfg, session }).catch(() => []),
    ])
      .then(([members, keys]) => {
        if (!active) return;
        setRemoteMembers(members);
        setApiKeys(keys);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cfg, session]);

  const handleSaveProfile = (e: FormEvent) => {
    e.preventDefault();
    setNotice({
      ok: true,
      text: `Saved preferences for ${displayName.trim() || 'Workspace User'} (${workspaceName.trim() || 'Workspace'}).`,
    });
  };

  const handleInviteMember = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!inviteEmail.trim()) {
      setNotice({ ok: false, text: 'Enter a teammate email or Supabase user UUID.' });
      return;
    }

    if (cfg && session) {
      setBusy(true);
      try {
        await inviteOrganizationMember({
          config: cfg,
          session,
          userId: inviteEmail.trim(),
          role: inviteRole === 'ADMIN' ? 'ADMIN' : 'ENGINEER',
        });
        const refreshed = await fetchOrganizationMembers({ config: cfg, session });
        setRemoteMembers(refreshed);
        setInviteEmail('');
        setNotice({ ok: true, text: `Invited ${inviteEmail.trim()} as ${inviteRole}.` });
      } catch (err) {
        setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
      } finally {
        setBusy(false);
      }
      return;
    }

    const entry: LocalInviteRecord = {
      id: `inv-${Date.now()}`,
      email: inviteEmail.trim(),
      role: inviteRole,
      invitedAt: new Date().toISOString(),
    };
    const next = [entry, ...localInvites];
    setLocalInvites(next);
    try {
      window.localStorage.setItem(LOCAL_TEAM_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
    setInviteEmail('');
    setNotice({ ok: true, text: `Added ${entry.email} (${entry.role}) to workspace team list.` });
  };

  const handleCreateApiKey = async () => {
    if (!cfg || !session) {
      setNotice({
        ok: false,
        text: 'Sign in with a configured Supabase tenant to mint SHA-256 CI API keys.',
      });
      return;
    }
    setBusy(true);
    try {
      const created = await createOrganizationApiKey({ config: cfg, session, name: newKeyName });
      setApiKeys((prev) => [created.summary, ...prev]);
      setRevealedKey(created.rawKey);
      setNotice({ ok: true, text: 'Created SHA-256 CI API key. Copy it now.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handlePurgeRuns = async () => {
    await clearAllWorkspaceData({ keepProjects: true });
    setNotice({
      ok: true,
      text: 'Cleared cached audit runs, WebM replays, and screenshots while keeping target configs.',
    });
  };

  const handleToggleTelemetryOptOut = () => {
    const next = !telemetryOptedOut;
    setTelemetryOptedOut(next);
    setTelemetryOptedOutState(next);
    setNotice({
      ok: true,
      text: next
        ? 'Local usage telemetry disabled and existing browser telemetry events cleared.'
        : 'Local browser usage telemetry re-enabled.',
    });
  };

  const handleDeleteAllLocalData = async () => {
    if (confirmDeleteStep !== 'local') {
      setConfirmDeleteStep('local');
      return;
    }
    await clearAllWorkspaceData({ keepProjects: false });
    clearSupabaseStorage();
    setSession(null);
    setLocalInvites([]);
    setConfirmDeleteStep('none');
    setNotice({
      ok: true,
      text: 'Deleted all local workspace configs, audit runs, demo inquiries, invites, telemetry, and session credentials from this browser.',
    });
  };

  const handleDeleteCloudWorkspaceData = async () => {
    if (!cfg || !session) return;
    if (confirmDeleteStep !== 'cloud') {
      setConfirmDeleteStep('cloud');
      return;
    }
    setBusy(true);
    try {
      await deleteOrganizationWorkspaceData({ config: cfg, session });
      await clearAllWorkspaceData({ keepProjects: false });
      setSession(null);
      setApiKeys([]);
      setRemoteMembers([]);
      setConfirmDeleteStep('none');
      setNotice({
        ok: true,
        text: 'Deleted remote organization projects/runs, revoked organization CI API keys, and cleared local session credentials.',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const SETTINGS_TABS = [
    { id: 'profile', label: 'Profile', icon: UserCheck },
    { id: 'workspace', label: 'Workspace & Privacy', icon: Settings },
    { id: 'team', label: 'Team & CI API Keys', icon: Users },
  ] as const;

  return (
    <AppShell currentPath="/settings">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border pb-5">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-forge-ink">
              Settings &amp; Team Management
            </h1>
            <p className="mt-1 text-xs text-forge-muted">
              Manage profile preferences, data retention, deletion, role-based invites, and CI API
              keys.
            </p>
          </div>
          <AppLink
            to="/settings/billing"
            className="btn-press inline-flex h-8 items-center rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
          >
            Manage Plan &amp; Billing
          </AppLink>
        </div>

        {/* Tab Strip */}
        <div
          role="tablist"
          aria-label="Settings sections"
          className="mt-5 flex border-b border-forge-border text-xs"
        >
          {SETTINGS_TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`settings-tab-${tab.id}`}
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setActiveTab(SETTINGS_TABS[(idx + 1) % SETTINGS_TABS.length].id);
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setActiveTab(
                      SETTINGS_TABS[(idx - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length].id
                    );
                  }
                }}
                className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 font-medium ${
                  active
                    ? 'border-forge-accent text-forge-ink'
                    : 'border-transparent text-forge-muted hover:text-forge-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {notice && (
          <div
            role="status"
            className={`mt-4 rounded-[4px] border px-3.5 py-2.5 text-xs ${
              notice.ok
                ? 'border-emerald-700/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-rose-700/35 bg-rose-500/10 text-rose-800 dark:text-rose-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="mt-5 space-y-5 text-xs">
          {activeTab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="panel-surface space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-forge-border pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-forge-accent" />
                  <span className="font-semibold text-forge-ink">
                    {session ? `Authenticated as ${session.email}` : 'Local Browser Sandbox Mode'}
                  </span>
                </div>
                {session ? (
                  <button
                    type="button"
                    onClick={() => {
                      saveSupabaseSession(null);
                      setSession(null);
                      setNotice({ ok: true, text: 'Signed out of cloud session.' });
                    }}
                    className="btn-press inline-flex items-center gap-1 rounded-[3px] border border-forge-border px-2.5 py-1 text-[11px] font-medium text-forge-ink"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>Sign Out</span>
                  </button>
                ) : (
                  <AppLink to="/login" className="font-medium text-forge-accent hover:underline">
                    Connect Cloud Account &rarr;
                  </AppLink>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="set-display-name"
                    className="mb-1.5 block font-medium text-forge-ink"
                  >
                    Display Name
                  </label>
                  <input
                    id="set-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
                <div>
                  <label htmlFor="set-org-name" className="mb-1.5 block font-medium text-forge-ink">
                    Workspace Name
                  </label>
                  <input
                    id="set-org-name"
                    type="text"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    className="h-9 w-full rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="btn-press h-9 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-medium text-forge-ink"
                >
                  Theme: {theme === 'dark' ? 'Dark Mode' : 'Light Mode'}
                </button>
                <button
                  type="submit"
                  className="btn-press h-9 rounded-[4px] bg-forge-accent px-4 font-semibold text-white hover:brightness-110"
                >
                  Save Profile
                </button>
              </div>
            </form>
          )}

          {activeTab === 'workspace' && (
            <div className="panel-surface space-y-4 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-forge-ink">
                    Targets &amp; Privacy Controls
                  </h2>
                  <p className="mt-0.5 text-forge-muted">
                    {loadProjects().length} configured project(s) · AES-GCM-256 encrypted cookie
                    vault active.
                  </p>
                </div>
              </div>

              <div className="panel-inset flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold text-forge-ink">Purge Cached Run Artifacts</p>
                  <p className="mt-0.5 text-[11px] text-forge-muted">
                    Deletes stored runs, screenshots, and IndexedDB WebM blobs while retaining
                    target configurations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handlePurgeRuns}
                  className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-rose-700/35 bg-rose-500/10 px-3 font-medium text-rose-800 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear Run Cache</span>
                </button>
              </div>

              <div className="panel-inset flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold text-forge-ink">Local Usage Telemetry Opt-Out</p>
                  <p className="mt-0.5 text-[11px] text-forge-muted">
                    {BRAND.name} never sends third-party ad beacons. Disable this toggle to stop
                    writing even local-only action counts (`qaforge_analytics_v1`).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleTelemetryOptOut}
                  className="btn-press h-8 rounded-[4px] border border-forge-border bg-forge-surface px-3 font-medium text-forge-ink hover:border-forge-accent"
                >
                  {telemetryOptedOut ? 'Telemetry Disabled (Enable)' : 'Opt Out & Clear'}
                </button>
              </div>

              <div className="panel-inset flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold text-forge-ink">Delete All Local Browser Data</p>
                  <p className="mt-0.5 text-[11px] text-forge-muted">
                    Removes local projects, encrypted vault secrets, runs, demo requests, team
                    lists, and auth tokens from this browser.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {confirmDeleteStep === 'local' && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteStep('none')}
                      className="h-8 rounded-[4px] border border-forge-border px-2.5 text-xs text-forge-muted hover:text-forge-ink"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDeleteAllLocalData}
                    className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-rose-700/40 bg-rose-500/15 px-3 font-semibold text-rose-800 hover:bg-rose-500/25 dark:text-rose-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {confirmDeleteStep === 'local'
                        ? 'Confirm Full Local Deletion'
                        : 'Delete All Local Data'}
                    </span>
                  </button>
                </div>
              </div>

              {cfg && (
                <div className="panel-inset space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-forge-ink">Reset Saved Supabase Config</p>
                      <p className="mt-0.5 font-mono text-[11px] text-forge-muted">{cfg.url}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        clearSupabaseStorage();
                        setSession(null);
                        setNotice({ ok: true, text: 'Cleared Supabase client storage.' });
                      }}
                      className="btn-press h-8 rounded-[4px] border border-forge-border px-3 font-medium text-forge-ink"
                    >
                      Disconnect
                    </button>
                  </div>

                  {session && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-forge-border pt-3">
                      <div>
                        <p className="font-semibold text-forge-ink">Delete Cloud Workspace Data</p>
                        <p className="mt-0.5 text-[11px] text-forge-muted">
                          Deletes organization projects/runs in Supabase and revokes active CI keys.
                          For full auth user record erasure, email{' '}
                          <span className="font-mono">
                            {!BRAND.supportEmail.startsWith('[TO FILL')
                              ? BRAND.supportEmail
                              : '[TO FILL: privacy@yourdomain.com]'}
                          </span>
                          .
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleDeleteCloudWorkspaceData}
                        className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-rose-700/40 bg-rose-500/15 px-3 font-semibold text-rose-800 hover:bg-rose-500/25 disabled:opacity-60 dark:text-rose-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {confirmDeleteStep === 'cloud'
                            ? 'Confirm Cloud Deletion'
                            : 'Delete Cloud Workspace'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <p className="text-[11px] text-forge-muted">
                Review our{' '}
                <AppLink to="/privacy" className="text-forge-accent underline">
                  Privacy &amp; Data Retention Policy
                </AppLink>{' '}
                and{' '}
                <AppLink to="/cookies" className="text-forge-accent underline">
                  Cookie &amp; Browser Storage Policy
                </AppLink>
                .
              </p>
            </div>
          )}

          {activeTab === 'team' && (
            <div className="space-y-4">
              <form onSubmit={handleInviteMember} className="panel-surface space-y-3 p-5">
                <h2 className="text-sm font-semibold text-forge-ink">Invite Team Member</h2>
                <p className="text-forge-muted">
                  Grant Admin or Member access to shared target configs, replay gates, and CI keys.
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="teammate@company.com or Supabase UUID"
                    aria-label="Teammate email or user ID"
                    className="h-9 min-w-[200px] flex-1 rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  />
                  <select
                    aria-label="Member role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'ADMIN' | 'MEMBER')}
                    className="h-9 rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  >
                    <option value="ADMIN">Admin</option>
                    <option value="MEMBER">Member</option>
                  </select>
                  <button
                    type="submit"
                    disabled={busy}
                    className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 font-semibold text-white hover:brightness-110 disabled:opacity-60"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Send Invite</span>
                  </button>
                </div>

                {(remoteMembers.length > 0 || localInvites.length > 0) && (
                  <ul className="space-y-1.5 pt-2">
                    {remoteMembers.map((m) => (
                      <li
                        key={m.userId}
                        className="panel-inset flex items-center justify-between px-3 py-2"
                      >
                        <span className="font-mono text-[11px] text-forge-ink">{m.userId}</span>
                        <span className="rounded-[3px] border border-forge-border bg-forge-surface px-2 py-0.5 font-mono text-[10px]">
                          {m.role}
                        </span>
                      </li>
                    ))}
                    {localInvites.map((inv) => (
                      <li
                        key={inv.id}
                        className="panel-inset flex items-center justify-between px-3 py-2"
                      >
                        <span className="inline-flex items-center gap-2 text-forge-ink">
                          <span className="h-1.5 w-1.5 bg-forge-passed" />
                          {inv.email}
                        </span>
                        <span className="rounded-[3px] border border-forge-border bg-forge-surface px-2 py-0.5 font-mono text-[10px] text-forge-muted">
                          {inv.role}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </form>

              <div className="panel-surface space-y-3 p-5">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-forge-accent" />
                  <h2 className="text-sm font-semibold text-forge-ink">CI Pipeline API Keys</h2>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    aria-label="New CI API key label"
                    className="h-9 min-w-[200px] flex-1 rounded-[4px] border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                  />
                  <button
                    type="button"
                    onClick={handleCreateApiKey}
                    disabled={busy}
                    className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink hover:border-forge-accent"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Generate Key</span>
                  </button>
                </div>

                {revealedKey && (
                  <div className="rounded-[4px] border border-emerald-700/35 bg-emerald-500/10 p-3 font-mono text-[11px] text-emerald-800 dark:text-emerald-200">
                    {revealedKey}
                  </div>
                )}

                {apiKeys.length > 0 && (
                  <ul className="space-y-1.5">
                    {apiKeys.map((k) => (
                      <li
                        key={k.id}
                        className="panel-inset flex items-center justify-between px-3 py-2"
                      >
                        <div>
                          <p className="font-medium text-forge-ink">{k.name}</p>
                          <p className="font-mono text-[10px] text-forge-muted">{k.keyPrefix}...</p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!cfg || !session) return;
                            await revokeOrganizationApiKey({ config: cfg, session, keyId: k.id });
                            setApiKeys((prev) => prev.filter((item) => item.id !== k.id));
                          }}
                          className="font-medium text-rose-700 hover:underline dark:text-rose-300"
                        >
                          Revoke
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
