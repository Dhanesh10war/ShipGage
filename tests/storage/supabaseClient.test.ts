import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchProjectsFromSupabase,
  signInToSupabase,
  syncProjectToSupabase,
  syncTestRunToSupabase,
} from '../../src/storage/supabaseClient';
import type { Project, TestRun } from '../../src/types';

const cfg = {
  url: 'https://demo.supabase.co',
  anonKey: 'anon-key-123',
};

describe('Supabase Auth & Multi-Tenant PostgREST Client', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('signs in, provisions organization + member row, and syncs projects and runs', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.includes('/auth/v1/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'jwt-abc',
            refresh_token: 'ref-abc',
            user: { id: 'user-uuid-1', email: 'founder@qaforge.dev' },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/rest/v1/organization_members') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes('/rest/v1/organizations') && method === 'POST') {
        return new Response(JSON.stringify([{ id: 'org-uuid-1', name: 'QAForge Studio' }]), {
          status: 201,
        });
      }
      if (url.includes('/rest/v1/projects') && method === 'GET') {
        return new Response(
          JSON.stringify([
            {
              id: 'proj-cloud-1',
              name: 'Cloud App',
              base_url: 'https://cloud.app.dev',
              allowed_domains: ['cloud.app.dev'],
              destructive_actions_blocked: true,
            },
          ]),
          { status: 200 }
        );
      }
      return new Response('', { status: 201 });
    }) as unknown as typeof fetch;

    const session = await signInToSupabase({
      config: cfg,
      email: 'founder@qaforge.dev',
      password: 'secret-password',
      orgName: 'QAForge Studio',
      fetchFn: fetchMock,
    });

    expect(session.orgId).toBe('org-uuid-1');
    expect(session.orgName).toBe('QAForge Studio');

    const project: Project = {
      id: 'proj-cloud-1',
      name: 'Cloud App',
      baseUrl: 'https://cloud.app.dev',
      allowedDomains: ['cloud.app.dev'],
      destructiveActionsBlocked: true,
      encryptedStorageState: {
        algorithm: 'AES-GCM',
        keyMode: 'envelope-kms',
        iv: 'iv',
        salt: 'salt',
        ciphertext: 'cipher',
        wrappedDek: 'dek',
      },
      createdAt: '2026-12-06T00:00:00.000Z',
    };
    await syncProjectToSupabase({ config: cfg, session, project, fetchFn: fetchMock });

    const remoteProjects = await fetchProjectsFromSupabase({
      config: cfg,
      session,
      fetchFn: fetchMock,
    });
    expect(remoteProjects[0]?.baseUrl).toBe('https://cloud.app.dev');

    const run: TestRun = {
      id: 'run-sync-1',
      projectId: 'proj-cloud-1',
      projectName: 'Cloud App',
      targetUrl: 'https://cloud.app.dev',
      triggerType: 'MANUAL',
      status: 'FAILED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: 2,
      actionsExecutedCount: 4,
      defectsCount: 1,
      intermittentWarningsCount: 0,
      durationMs: 1800,
      crawlNodes: [],
      steps: [],
      defects: [
        {
          id: 'def-sync-1',
          testRunId: 'run-sync-1',
          type: 'Console',
          prdType: 'CONSOLE_ERROR',
          severity: 'HIGH',
          verificationStatus: 'VERIFIED_DEFECT',
          reproductionCount: 2,
          reproducedSuccessfully: true,
          errorMessage: 'TypeError: boom',
          pageUrl: 'https://cloud.app.dev',
          failingLocator: "page.getByRole('button', { name: 'Go' })",
          screenshotUrl: 'https://cdn.qaforge.dev/def-sync-1.png',
          reproductionSteps: [],
          snapshots: [],
          createdAt: '2026-12-06T00:00:00.000Z',
        },
      ],
      scripts: [
        {
          id: 'scr-sync-1',
          defectId: 'def-sync-1',
          scriptTitle: 'Regression test',
          fileName: 'regression.spec.ts',
          codeContent: 'test("x", async () => {});',
          createdAt: '2026-12-06T00:00:00.000Z',
        },
      ],
      logs: [],
      startedAt: '2026-12-06T00:00:00.000Z',
    };

    await syncTestRunToSupabase({ config: cfg, session, run, fetchFn: fetchMock });

    expect(calls.some((c) => c.url.endsWith('/rest/v1/projects?on_conflict=id'))).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/rest/v1/test_runs?on_conflict=id'))).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/rest/v1/detected_defects?on_conflict=id'))).toBe(
      true
    );
    expect(calls.some((c) => c.url.endsWith('/rest/v1/playwright_scripts?on_conflict=id'))).toBe(
      true
    );
  });
});
