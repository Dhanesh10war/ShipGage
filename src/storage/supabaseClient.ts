import type { DetectedDefect, PlaywrightScript, Project, TestRun } from '../types';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface SupabaseSession {
  accessToken: string;
  refreshToken?: string;
  userId: string;
  email: string;
  orgId: string;
  orgName: string;
  expiresAt?: number;
}

const SUPABASE_CONFIG_KEY = 'qaforge_supabase_config_v1';
const SUPABASE_SESSION_KEY = 'qaforge_supabase_session_v1';
const EARLY_ACCESS_PASS_KEY = 'qaforge_early_access_pass_v1';

export function loadEarlyAccessPass(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage?.getItem(EARLY_ACCESS_PASS_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveEarlyAccessPass(code: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!code || !code.trim()) {
      window.sessionStorage?.removeItem(EARLY_ACCESS_PASS_KEY);
      return;
    }
    window.sessionStorage?.setItem(EARLY_ACCESS_PASS_KEY, code.trim());
  } catch {
    // Ignore storage errors
  }
}

function hasWindowStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  const envUrl = envObj.VITE_SUPABASE_URL?.trim();
  const envKey = envObj.VITE_SUPABASE_ANON_KEY?.trim();

  if (envUrl && envKey) {
    return { url: envUrl.replace(/\/+$/, ''), anonKey: envKey };
  }

  if (!hasWindowStorage()) return null;
  try {
    const raw = window.localStorage.getItem(SUPABASE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SupabaseConfig>;
    if (!parsed.url?.trim() || !parsed.anonKey?.trim()) return null;
    return { url: parsed.url.trim().replace(/\/+$/, ''), anonKey: parsed.anonKey.trim() };
  } catch {
    return null;
  }
}

export function saveSupabaseConfig(config: SupabaseConfig | null): void {
  if (!hasWindowStorage()) return;
  if (!config || !config.url.trim() || !config.anonKey.trim()) {
    window.localStorage.removeItem(SUPABASE_CONFIG_KEY);
    return;
  }
  const normalizedUrl = config.url.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    throw new Error('Invalid Supabase URL format.');
  }
  const isLocalDev =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalDev) {
    throw new Error('Supabase URL must use HTTPS (except localhost for local development).');
  }
  window.localStorage.setItem(
    SUPABASE_CONFIG_KEY,
    JSON.stringify({ url: normalizedUrl, anonKey: config.anonKey.trim() })
  );
}

export function loadSupabaseSession(): SupabaseSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      window.sessionStorage?.getItem(SUPABASE_SESSION_KEY) ??
      window.localStorage?.getItem(SUPABASE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SupabaseSession;
    if (!parsed?.accessToken || !parsed?.userId) return null;
    if (parsed.expiresAt && parsed.expiresAt * 1000 <= Date.now()) {
      saveSupabaseSession(null);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveSupabaseSession(
  session: SupabaseSession | null,
  options: { rememberAcrossRestarts?: boolean } = {}
): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(SUPABASE_SESSION_KEY);
    window.localStorage?.removeItem(SUPABASE_SESSION_KEY);
    if (!session) return;
    const serialized = JSON.stringify(session);
    if (options.rememberAcrossRestarts) {
      window.localStorage?.setItem(SUPABASE_SESSION_KEY, serialized);
    } else if (window.sessionStorage) {
      window.sessionStorage.setItem(SUPABASE_SESSION_KEY, serialized);
    } else {
      window.localStorage?.setItem(SUPABASE_SESSION_KEY, serialized);
    }
  } catch {
    // Ignore storage failures
  }
}

export function clearSupabaseStorage(): void {
  saveSupabaseSession(null);
  saveSupabaseConfig(null);
  saveEarlyAccessPass(null);
}

function buildRestHeaders(
  config: SupabaseConfig,
  accessToken: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    apikey: config.anonKey,
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

export async function signInToSupabase(params: {
  config: SupabaseConfig;
  email: string;
  password: string;
  mode?: 'signin' | 'signup';
  orgName?: string;
  fetchFn?: typeof fetch;
}): Promise<SupabaseSession> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable.');
  }

  const endpoint =
    params.mode === 'signup'
      ? `${params.config.url}/auth/v1/signup`
      : `${params.config.url}/auth/v1/token?grant_type=password`;

  const authRes = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      apikey: params.config.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email.trim(),
      password: params.password,
    }),
  });

  if (!authRes.ok) {
    const errText = await authRes.text().catch(() => '');
    throw new Error(errText || `Supabase auth failed with HTTP ${authRes.status}`);
  }

  const authData = (await authRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
    user?: { id: string; email?: string };
  };

  if (!authData.access_token || !authData.user?.id) {
    throw new Error(
      'Supabase did not return an active session token (check email confirmation settings).'
    );
  }

  const membership = await ensureDefaultOrganization({
    config: params.config,
    accessToken: authData.access_token,
    userId: authData.user.id,
    orgName: params.orgName ?? `${params.email.split('@')[0] || 'qaforge'} Workspace`,
    fetchFn: fetchImpl,
  });

  const session: SupabaseSession = {
    accessToken: authData.access_token,
    refreshToken: authData.refresh_token,
    expiresAt: authData.expires_at,
    userId: authData.user.id,
    email: authData.user.email ?? params.email.trim(),
    orgId: membership.orgId,
    orgName: membership.orgName,
  };
  saveSupabaseSession(session);
  return session;
}

export async function ensureDefaultOrganization(params: {
  config: SupabaseConfig;
  accessToken: string;
  userId: string;
  orgName: string;
  fetchFn?: typeof fetch;
}): Promise<{ orgId: string; orgName: string }> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const membersUrl = `${params.config.url}/rest/v1/organization_members?select=org_id,organizations(id,name)&user_id=eq.${encodeURIComponent(
    params.userId
  )}&limit=1`;

  const existingRes = await fetchImpl(membersUrl, {
    method: 'GET',
    headers: buildRestHeaders(params.config, params.accessToken),
  });

  if (existingRes.ok) {
    const rows = (await existingRes.json()) as Array<{
      org_id: string;
      organizations?: { id: string; name: string } | null;
    }>;
    if (rows.length > 0 && rows[0].org_id) {
      return {
        orgId: rows[0].org_id,
        orgName: rows[0].organizations?.name ?? params.orgName,
      };
    }
  }

  // Create default organization + owner membership matching supabase/schema.sql
  const createOrgRes = await fetchImpl(`${params.config.url}/rest/v1/organizations`, {
    method: 'POST',
    headers: buildRestHeaders(params.config, params.accessToken, {
      Prefer: 'return=representation',
    }),
    body: JSON.stringify({ name: params.orgName }),
  });

  if (!createOrgRes.ok) {
    const errText = await createOrgRes.text().catch(() => '');
    throw new Error(errText || `Failed to create organization (HTTP ${createOrgRes.status})`);
  }

  const createdOrgs = (await createOrgRes.json()) as Array<{ id: string; name: string }>;
  const org = createdOrgs[0];
  if (!org?.id) {
    throw new Error('Organization creation returned empty row.');
  }

  const createMemberRes = await fetchImpl(`${params.config.url}/rest/v1/organization_members`, {
    method: 'POST',
    headers: buildRestHeaders(params.config, params.accessToken, {
      Prefer: 'return=minimal',
    }),
    body: JSON.stringify({
      org_id: org.id,
      user_id: params.userId,
      role: 'ADMIN',
    }),
  });

  if (!createMemberRes.ok) {
    const errText = await createMemberRes.text().catch(() => '');
    throw new Error(
      errText || `Failed to bind organization_members (HTTP ${createMemberRes.status})`
    );
  }

  return { orgId: org.id, orgName: org.name };
}

export interface OrganizationMember {
  id: string;
  orgId: string;
  userId: string;
  role: 'ADMIN' | 'Engineer' | 'VIEWER' | 'MEMBER' | string;
  createdAt: string;
}

export interface OrganizationApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface BillingSummary {
  planTier: 'starter' | 'growth' | 'enterprise';
  status: string;
  stripeCustomerId?: string | null;
  runsUsedCurrentMonth: number;
  reservedUnitsCurrentMonth?: number;
  monthlyRunLimit: number;
}

export function isHostedSupabaseEnvConfigured(): boolean {
  const envObj = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  return Boolean(envObj.VITE_SUPABASE_URL?.trim() && envObj.VITE_SUPABASE_ANON_KEY?.trim());
}

export function buildSupabaseOAuthUrl(params: {
  config: SupabaseConfig;
  provider: 'github' | 'google';
  redirectTo: string;
}): string {
  const u = new URL(`${params.config.url}/auth/v1/authorize`);
  u.searchParams.set('provider', params.provider);
  u.searchParams.set('redirect_to', params.redirectTo);
  return u.toString();
}

export async function completeOAuthSessionFromHash(params: {
  config: SupabaseConfig;
  hashFragment: string;
  orgName?: string;
  fetchFn?: typeof fetch;
}): Promise<SupabaseSession | null> {
  const cleanHash = params.hashFragment.replace(/^#/, '');
  if (!cleanHash.includes('access_token=')) return null;
  const qs = new URLSearchParams(cleanHash);
  const accessToken = qs.get('access_token');
  const refreshToken = qs.get('refresh_token') ?? undefined;
  const expiresIn = Number(qs.get('expires_in') ?? 3600);
  if (!accessToken) return null;

  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const userRes = await fetchImpl(`${params.config.url}/auth/v1/user`, {
    headers: buildRestHeaders(params.config, accessToken),
  });
  if (!userRes.ok) return null;
  const user = (await userRes.json()) as { id?: string; email?: string };
  if (!user?.id) return null;

  const membership = await ensureDefaultOrganization({
    config: params.config,
    accessToken,
    userId: user.id,
    orgName: params.orgName ?? `${(user.email || 'team').split('@')[0]} Workspace`,
    fetchFn: fetchImpl,
  });

  const session: SupabaseSession = {
    accessToken,
    refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + expiresIn,
    userId: user.id,
    email: user.email ?? 'oauth-user@qaforge.dev',
    orgId: membership.orgId,
    orgName: membership.orgName,
  };
  saveSupabaseSession(session);
  return session;
}

export async function syncProjectToSupabase(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  project: Project;
  fetchFn?: typeof fetch;
}): Promise<void> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const row = {
    id: params.project.id,
    org_id: params.session.orgId,
    name: params.project.name,
    base_url: params.project.baseUrl,
    encrypted_storage_state: params.project.encryptedStorageState ?? null,
    kms_wrapped_dek: params.project.encryptedStorageState?.wrappedDek ?? null,
    vault_key_version: params.project.encryptedStorageState
      ? `${params.project.encryptedStorageState.algorithm}-${params.project.encryptedStorageState.keyMode}`
      : null,
    allowed_domains: params.project.allowedDomains,
    destructive_actions_blocked: params.project.destructiveActionsBlocked,
    github_repo: params.project.githubRepo ?? null,
    slack_webhook_url: params.project.slackWebhookUrl ?? null,
    updated_at: new Date().toISOString(),
  };

  const res = await fetchImpl(`${params.config.url}/rest/v1/projects?on_conflict=id`, {
    method: 'POST',
    headers: buildRestHeaders(params.config, params.session.accessToken, {
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify(row),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to sync project to Supabase (HTTP ${res.status})`);
  }
}

export async function fetchProjectsFromSupabase(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  fetchFn?: typeof fetch;
}): Promise<Project[]> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const res = await fetchImpl(
    `${params.config.url}/rest/v1/projects?org_id=eq.${encodeURIComponent(
      params.session.orgId
    )}&order=created_at.asc`,
    {
      method: 'GET',
      headers: buildRestHeaders(params.config, params.session.accessToken),
    }
  );
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to fetch Supabase projects (HTTP ${res.status})`);
  }
  const rows = (await res.json()) as Array<{
    id: string;
    name: string;
    base_url: string;
    encrypted_storage_state?: Project['encryptedStorageState'] | null;
    allowed_domains?: string[] | null;
    destructive_actions_blocked?: boolean | null;
    github_repo?: string | null;
    slack_webhook_url?: string | null;
    created_at?: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    allowedDomains: row.allowed_domains ?? [],
    destructiveActionsBlocked: row.destructive_actions_blocked ?? true,
    encryptedStorageState: row.encrypted_storage_state ?? undefined,
    storageStateLocked: Boolean(row.encrypted_storage_state),
    githubRepo: row.github_repo ?? undefined,
    slackWebhookUrl: row.slack_webhook_url ?? undefined,
    createdAt: row.created_at ?? new Date().toISOString(),
  }));
}

export async function syncTestRunToSupabase(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  run: TestRun;
  fetchFn?: typeof fetch;
}): Promise<void> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;

  const runRes = await fetchImpl(`${params.config.url}/rest/v1/test_runs?on_conflict=id`, {
    method: 'POST',
    headers: buildRestHeaders(params.config, params.session.accessToken, {
      Prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify({
      id: params.run.id,
      project_id: params.run.projectId,
      target_url: params.run.targetUrl,
      trigger_type: params.run.triggerType,
      status: params.run.status,
      execution_mode: params.run.executionMode,
      pages_crawled_count: params.run.pagesCrawledCount,
      actions_executed_count: params.run.actionsExecutedCount,
      defects_count: params.run.defectsCount,
      intermittent_warnings_count: params.run.intermittentWarningsCount,
      duration_ms: params.run.durationMs,
      replay_video_url: params.run.replayVideoUrl?.startsWith('http')
        ? params.run.replayVideoUrl
        : null,
      artifact_urls: (params.run.artifactUrls ?? []).filter((u) => u.startsWith('http')),
      logs: params.run.logs.slice(0, 200),
      completed_at: params.run.completedAt ?? null,
      created_at: params.run.startedAt,
    }),
  });
  if (!runRes.ok) {
    const err = await runRes.text().catch(() => '');
    throw new Error(err || `Failed to sync test_run (HTTP ${runRes.status})`);
  }

  if (params.run.defects.length > 0) {
    const defectRows = params.run.defects.map((d: DetectedDefect) => ({
      id: d.id,
      test_run_id: params.run.id,
      type: d.type,
      prd_type: d.prdType,
      severity: d.severity,
      verification_status: d.verificationStatus,
      reproduction_count: d.reproductionCount,
      error_message: d.errorMessage,
      page_url: d.pageUrl,
      failing_locator: d.failingLocator,
      fallback_locators: d.fallbackLocators ?? [],
      healed_from_locator: d.healedFromLocator ?? null,
      healed_to_locator: d.healedToLocator ?? null,
      http_status: d.httpStatus ?? null,
      endpoint_url: d.endpointUrl ?? null,
      gemini_vision_report: d.geminiVisionReport ?? null,
      root_cause: d.rootCause ?? null,
      baseline_screenshot_url: d.baselineScreenshotUrl?.startsWith('http')
        ? d.baselineScreenshotUrl
        : null,
      stack_trace: d.stackTrace ?? null,
      reproduction_steps: d.reproductionSteps.map((s) => ({
        stepIndex: s.stepIndex,
        actionType: s.actionType,
        targetLocator: s.targetLocator,
        inputValue: s.inputValue,
      })),
      reproduced_successfully: d.reproducedSuccessfully,
      screenshot_url: d.screenshotUrl?.startsWith('http') ? d.screenshotUrl : null,
    }));

    const defRes = await fetchImpl(`${params.config.url}/rest/v1/detected_defects?on_conflict=id`, {
      method: 'POST',
      headers: buildRestHeaders(params.config, params.session.accessToken, {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify(defectRows),
    });
    if (!defRes.ok) {
      const err = await defRes.text().catch(() => '');
      throw new Error(err || `Failed to sync detected_defects (HTTP ${defRes.status})`);
    }
  }

  if (params.run.scripts.length > 0) {
    const scriptRows = params.run.scripts.map((s: PlaywrightScript) => ({
      id: s.id,
      defect_id: s.defectId,
      script_title: s.scriptTitle,
      file_name: s.fileName,
      code_content: s.codeContent,
      healed_from_locator: s.healedFromLocator ?? null,
      healed_to_locator: s.healedToLocator ?? null,
    }));
    const scriptRes = await fetchImpl(
      `${params.config.url}/rest/v1/playwright_scripts?on_conflict=id`,
      {
        method: 'POST',
        headers: buildRestHeaders(params.config, params.session.accessToken, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(scriptRows),
      }
    );
    if (!scriptRes.ok) {
      const err = await scriptRes.text().catch(() => '');
      throw new Error(err || `Failed to sync playwright_scripts (HTTP ${scriptRes.status})`);
    }
  }
}

export async function fetchOrganizationMembers(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  fetchFn?: typeof fetch;
}): Promise<OrganizationMember[]> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const res = await fetchImpl(
    `${params.config.url}/rest/v1/organization_members?org_id=eq.${encodeURIComponent(
      params.session.orgId
    )}&order=created_at.asc`,
    { headers: buildRestHeaders(params.config, params.session.accessToken) }
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<{
    id: string;
    org_id: string;
    user_id: string;
    role: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    userId: r.user_id,
    role: r.role,
    createdAt: r.created_at,
  }));
}

export async function inviteOrganizationMember(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  userId: string;
  role: 'ADMIN' | 'ENGINEER' | 'VIEWER';
  fetchFn?: typeof fetch;
}): Promise<void> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const res = await fetchImpl(`${params.config.url}/rest/v1/organization_members`, {
    method: 'POST',
    headers: buildRestHeaders(params.config, params.session.accessToken, {
      Prefer: 'return=minimal',
    }),
    body: JSON.stringify({
      org_id: params.session.orgId,
      user_id: params.userId.trim(),
      role: params.role,
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to invite member (HTTP ${res.status})`);
  }
}

async function sha256HexClient(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function listOrganizationApiKeys(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  fetchFn?: typeof fetch;
}): Promise<OrganizationApiKeySummary[]> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const res = await fetchImpl(
    `${params.config.url}/rest/v1/api_keys?org_id=eq.${encodeURIComponent(
      params.session.orgId
    )}&revoked_at=is.null&order=created_at.desc`,
    { headers: buildRestHeaders(params.config, params.session.accessToken) }
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<{
    id: string;
    name: string;
    key_prefix: string;
    created_at: string;
    last_used_at?: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    keyPrefix: r.key_prefix,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at ?? undefined,
  }));
}

export async function createOrganizationApiKey(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  name: string;
  fetchFn?: typeof fetch;
}): Promise<{ summary: OrganizationApiKeySummary; rawKey: string }> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const randomBytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(randomBytes);
  const tokenSecret = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const rawKey = `qaforge_live_${tokenSecret}`;
  const keyHash = await sha256HexClient(rawKey);
  const keyPrefix = rawKey.slice(0, 16);

  const res = await fetchImpl(`${params.config.url}/rest/v1/api_keys`, {
    method: 'POST',
    headers: buildRestHeaders(params.config, params.session.accessToken, {
      Prefer: 'return=representation',
    }),
    body: JSON.stringify({
      org_id: params.session.orgId,
      name: params.name.trim() || 'CI Pipeline Key',
      key_prefix: keyPrefix,
      key_hash: keyHash,
      created_by: params.session.userId,
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to create API key (HTTP ${res.status})`);
  }
  const rows = (await res.json()) as Array<{
    id: string;
    name: string;
    key_prefix: string;
    created_at: string;
  }>;
  const row = rows[0];
  return {
    rawKey,
    summary: {
      id: row?.id ?? keyPrefix,
      name: row?.name ?? params.name,
      keyPrefix: row?.key_prefix ?? keyPrefix,
      createdAt: row?.created_at ?? new Date().toISOString(),
    },
  };
}

export async function revokeOrganizationApiKey(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  keyId: string;
  fetchFn?: typeof fetch;
}): Promise<void> {
  if (!params.session.orgId?.trim()) {
    throw new Error('Organization context is required to revoke an API key.');
  }
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const res = await fetchImpl(
    `${params.config.url}/rest/v1/api_keys?id=eq.${encodeURIComponent(params.keyId)}&org_id=eq.${encodeURIComponent(params.session.orgId)}`,
    {
      method: 'PATCH',
      headers: buildRestHeaders(params.config, params.session.accessToken, {
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify({ revoked_at: new Date().toISOString() }),
    }
  );
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to revoke API key (HTTP ${res.status})`);
  }
}

export async function fetchBillingSummaryFromSupabase(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  fetchFn?: typeof fetch;
}): Promise<BillingSummary> {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const headers = buildRestHeaders(params.config, params.session.accessToken);
  const [subRes, quotaRes] = await Promise.all([
    fetchImpl(
      `${params.config.url}/rest/v1/org_subscriptions?org_id=eq.${encodeURIComponent(
        params.session.orgId
      )}&limit=1`,
      { headers }
    ),
    fetchImpl(
      `${params.config.url}/rest/v1/org_usage_quotas?org_id=eq.${encodeURIComponent(
        params.session.orgId
      )}&limit=1`,
      { headers }
    ),
  ]);
  const subs = subRes.ok ? ((await subRes.json()) as Array<Record<string, unknown>>) : [];
  const quotas = quotaRes.ok ? ((await quotaRes.json()) as Array<Record<string, unknown>>) : [];
  const sub = subs[0];
  const quota = quotas[0];
  const rawTier = String(sub?.plan_tier ?? quota?.plan_tier ?? 'starter');
  const planTier =
    rawTier === 'enterprise' || rawTier === 'growth' ? rawTier : ('starter' as const);

  return {
    planTier,
    status: String(sub?.status ?? 'active'),
    stripeCustomerId: typeof sub?.stripe_customer_id === 'string' ? sub.stripe_customer_id : null,
    runsUsedCurrentMonth: Number(quota?.runs_used_current_month ?? 0),
    reservedUnitsCurrentMonth: Number(quota?.reserved_units_current_month ?? 0),
    monthlyRunLimit: Number(
      quota?.monthly_run_limit ??
        (planTier === 'enterprise' ? 25000 : planTier === 'growth' ? 2000 : 150)
    ),
  };
}

/**
 * Deletes remote organization projects/runs (cascading test_runs, defects, and scripts via DB FK)
 * and revokes organization CI API keys under the caller's authenticated Supabase JWT + RLS scope,
 * then clears local Supabase credentials.
 */
export async function deleteOrganizationWorkspaceData(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  fetchFn?: typeof fetch;
}): Promise<void> {
  if (!params.session.orgId?.trim()) {
    throw new Error('Organization context is required for remote workspace deletion.');
  }
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const headers = buildRestHeaders(params.config, params.session.accessToken, {
    Prefer: 'return=minimal',
  });
  const orgFilter = `org_id=eq.${encodeURIComponent(params.session.orgId)}`;

  const [projRes, keysRes] = await Promise.all([
    fetchImpl(`${params.config.url}/rest/v1/projects?${orgFilter}`, {
      method: 'DELETE',
      headers,
    }),
    fetchImpl(`${params.config.url}/rest/v1/api_keys?${orgFilter}&revoked_at=is.null`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ revoked_at: new Date().toISOString() }),
    }),
  ]);

  if (!projRes.ok) {
    const err = await projRes.text().catch(() => '');
    throw new Error(err || `Failed to delete remote workspace projects (HTTP ${projRes.status})`);
  }
  if (!keysRes.ok && keysRes.status !== 403) {
    const err = await keysRes.text().catch(() => '');
    throw new Error(err || `Failed to revoke remote API keys (HTTP ${keysRes.status})`);
  }

  clearSupabaseStorage();
}

/**
 * Deletes specific project records by ID within the authenticated user's organization scope.
 */
export async function deleteProjectsFromSupabase(params: {
  config: SupabaseConfig;
  session: SupabaseSession;
  projectIds: string[];
  fetchFn?: typeof fetch;
}): Promise<void> {
  const cleanIds = Array.from(new Set(params.projectIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0 || !params.session.orgId?.trim()) return;

  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const headers = buildRestHeaders(params.config, params.session.accessToken, {
    Prefer: 'return=minimal',
  });
  const encodedIds = cleanIds.map((id) => encodeURIComponent(id)).join(',');
  const orgFilter = `org_id=eq.${encodeURIComponent(params.session.orgId)}`;
  const res = await fetchImpl(
    `${params.config.url}/rest/v1/projects?${orgFilter}&id=in.(${encodedIds})`,
    {
      method: 'DELETE',
      headers,
    }
  );
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Failed to delete remote project(s) (HTTP ${res.status})`);
  }
}
