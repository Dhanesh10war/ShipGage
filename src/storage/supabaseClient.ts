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
  window.localStorage.setItem(
    SUPABASE_CONFIG_KEY,
    JSON.stringify({ url: config.url.trim().replace(/\/+$/, ''), anonKey: config.anonKey.trim() })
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
    created_at?: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    allowedDomains: row.allowed_domains ?? [],
    destructiveActionsBlocked: row.destructive_actions_blocked ?? true,
    encryptedStorageState: row.encrypted_storage_state ?? undefined,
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
      trigger_type: params.run.triggerType,
      status: params.run.status,
      pages_crawled_count: params.run.pagesCrawledCount,
      actions_executed_count: params.run.actionsExecutedCount,
      defects_count: params.run.defectsCount,
      duration_ms: params.run.durationMs,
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
      type: d.prdType,
      severity: d.severity,
      error_message: d.errorMessage,
      page_url: d.pageUrl,
      failing_locator: d.failingLocator,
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
