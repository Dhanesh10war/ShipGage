import type { DetectedDefect, PlaywrightScript, Project } from '../types';
import { buildGitHubIssueMarkdown } from '../utils/issueFormatter';

export interface GitHubIssuePublishResult {
  number: number;
  htmlUrl: string;
  title: string;
  via: 'dev-relay' | 'remote-worker-relay' | 'direct-api';
}

export function isValidGitHubRepoSlug(repo: string | undefined): repo is string {
  if (!repo) return false;
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim());
}

/**
 * Publishes a pre-formatted QAForge defect issue to GitHub via:
 * 1) Local Vite dev bridge (/api/github-issue) when running locally,
 * 2) Remote Playwright Worker relay (<workerUrl>/github-issue) when configured, or
 * 3) Direct GitHub REST API (POST https://api.github.com/repos/{owner}/{repo}/issues).
 */
export async function publishGitHubIssue(params: {
  defect: DetectedDefect;
  project?: Project;
  script?: PlaywrightScript;
  token?: string;
  labels?: string[];
  playwrightBridgeAvailable?: boolean;
  fetchFn?: typeof fetch;
}): Promise<GitHubIssuePublishResult> {
  const { defect, project, script, labels = ['qaforge', 'bug'] } = params;
  const repo = project?.githubRepo?.trim();
  if (!isValidGitHubRepoSlug(repo)) {
    throw new Error('Project GitHub Repo must be in "owner/repo" format.');
  }

  const title = `[QAForge] ${defect.type}: ${defect.errorMessage.slice(0, 72)}`;
  const body = buildGitHubIssueMarkdown(defect, project, script);
  const token = params.token?.trim();
  const fetchImpl = params.fetchFn ?? globalThis.fetch;

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment.');
  }

  const remoteBase = project?.remoteWorkerUrl?.trim().replace(/\/+$/, '');
  const payload = { repo, title, body, labels, token: token || undefined };

  if (params.playwrightBridgeAvailable) {
    const res = await fetchImpl('/api/github-issue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `Dev relay returned HTTP ${res.status}`);
    }
    const created = (await res.json()) as { number: number; html_url: string; title?: string };
    return {
      number: created.number,
      htmlUrl: created.html_url,
      title: created.title ?? title,
      via: 'dev-relay',
    };
  }

  if (remoteBase) {
    const res = await fetchImpl(`${remoteBase}/github-issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `Remote worker relay returned HTTP ${res.status}`);
    }
    const created = (await res.json()) as { number: number; html_url: string; title?: string };
    return {
      number: created.number,
      htmlUrl: created.html_url,
      title: created.title ?? title,
      via: 'remote-worker-relay',
    };
  }

  if (!token) {
    throw new Error(
      'GitHub Personal Access Token (or server GITHUB_TOKEN on dev/worker relay) is required to create an issue via API.'
    );
  }

  const res = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title, body, labels }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `GitHub API returned HTTP ${res.status}`);
  }

  const created = (await res.json()) as { number: number; html_url: string; title?: string };
  return {
    number: created.number,
    htmlUrl: created.html_url,
    title: created.title ?? title,
    via: 'direct-api',
  };
}
