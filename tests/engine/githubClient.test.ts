import { describe, expect, it, vi } from 'vitest';
import { isValidGitHubRepoSlug, publishGitHubIssue } from '../../src/engine/githubClient';
import type { DetectedDefect, Project } from '../../src/types';

const sampleProject: Project = {
  id: 'proj-gh',
  name: 'Acme App',
  baseUrl: 'https://staging.acme.dev',
  allowedDomains: ['staging.acme.dev'],
  destructiveActionsBlocked: true,
  githubRepo: 'acme/web-app',
  createdAt: '2026-12-06T00:00:00.000Z',
};

const sampleDefect: DetectedDefect = {
  id: 'def-gh-1',
  testRunId: 'run-1',
  type: 'Network500',
  prdType: 'NETWORK_FAILURE',
  severity: 'CRITICAL',
  verificationStatus: 'VERIFIED_DEFECT',
  reproductionCount: 2,
  reproducedSuccessfully: true,
  errorMessage: 'HTTP 500 on POST /api/checkout',
  pageUrl: 'https://staging.acme.dev/cart',
  failingLocator: "page.getByRole('button', { name: 'Pay' })",
  httpStatus: 500,
  reproductionSteps: [],
  snapshots: [],
  createdAt: '2026-12-06T00:00:00.000Z',
};

describe('GitHub REST Issue Publisher', () => {
  it('validates owner/repo slugs', () => {
    expect(isValidGitHubRepoSlug('acme/web-app')).toBe(true);
    expect(isValidGitHubRepoSlug('invalid-slug')).toBe(false);
    expect(isValidGitHubRepoSlug('')).toBe(false);
  });

  it('publishes through local dev relay, remote worker relay, and direct GitHub REST API', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 201,
      json: async () => ({
        number: 42,
        html_url: 'https://github.com/acme/web-app/issues/42',
        title: '[QAForge] Network500: HTTP 500 on POST /api/checkout',
      }),
    })) as unknown as typeof fetch;

    const devRes = await publishGitHubIssue({
      defect: sampleDefect,
      project: sampleProject,
      playwrightBridgeAvailable: true,
      fetchFn: fetchMock,
    });
    expect(devRes.via).toBe('dev-relay');
    expect(devRes.number).toBe(42);
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      '/api/github-issue'
    );

    const workerRes = await publishGitHubIssue({
      defect: sampleDefect,
      project: { ...sampleProject, remoteWorkerUrl: 'https://worker.qaforge.dev/' },
      fetchFn: fetchMock,
    });
    expect(workerRes.via).toBe('remote-worker-relay');
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[1]?.[0]).toBe(
      'https://worker.qaforge.dev/github-issue'
    );

    const directRes = await publishGitHubIssue({
      defect: sampleDefect,
      project: sampleProject,
      token: 'ghp_test_token_123',
      fetchFn: fetchMock,
    });
    expect(directRes.via).toBe('direct-api');
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[2]?.[0]).toBe(
      'https://api.github.com/repos/acme/web-app/issues'
    );
  });

  it('rejects direct API publish without a token', async () => {
    await expect(
      publishGitHubIssue({
        defect: sampleDefect,
        project: sampleProject,
      })
    ).rejects.toThrow(/Token/i);
  });
});
