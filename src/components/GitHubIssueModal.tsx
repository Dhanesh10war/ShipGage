import { useState } from 'react';
import { BRAND } from '../config/brand';
import { toSafeHttpUrl } from '../lib/safeUrl';
import { Check, Copy, ExternalLink, Github, Send, X } from 'lucide-react';
import { publishGitHubIssue } from '../engine/githubClient';
import { trackProductEvent } from '../engine/telemetryEvents';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import type { DetectedDefect, PlaywrightScript, Project } from '../types';
import { buildGitHubIssueMarkdown } from '../utils/issueFormatter';

interface GitHubIssueModalProps {
  defect: DetectedDefect | null;
  project?: Project;
  script?: PlaywrightScript;
  playwrightBridgeAvailable?: boolean;
  onClose: () => void;
}

export function GitHubIssueModal({
  defect,
  project,
  script,
  playwrightBridgeAvailable = false,
  onClose,
}: GitHubIssueModalProps) {
  const [copied, setCopied] = useState(false);
  const [githubToken, setGithubToken] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{
    ok: boolean;
    text: string;
    url?: string;
  } | null>(null);
  const dialogRef = useModalAccessibility(Boolean(defect), onClose);

  if (!defect) return null;

  const title = `[${BRAND.name}] ${defect.type}: ${defect.errorMessage.slice(0, 72)}`;
  const markdown = buildGitHubIssueMarkdown(defect, project, script);
  const githubNewUrl = project?.githubRepo
    ? `https://github.com/${project.githubRepo}/issues/new?title=${encodeURIComponent(
        title
      )}&body=${encodeURIComponent(markdown.slice(0, 3500))}`
    : null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard unavailability
    }
  };

  const handlePublishViaApi = async () => {
    setPublishing(true);
    setPublishResult(null);
    try {
      const created = await publishGitHubIssue({
        defect,
        project,
        script,
        token: githubToken,
        playwrightBridgeAvailable,
      });
      setPublishResult({
        ok: true,
        text: `Created GitHub Issue #${created.number} (${created.via})`,
        url: created.htmlUrl,
      });
      trackProductEvent('issue_published', { via: created.via, number: created.number });
    } catch (err) {
      setPublishResult({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="github-modal-title"
    >
      <div className="modal-panel-enter panel-surface flex w-full max-w-2xl flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Github className="h-4 w-4 text-forge-ink" />
            <div>
              <h2 id="github-modal-title" className="text-sm font-semibold text-forge-ink">
                1-Click GitHub Issue Draft
              </h2>
              <p className="text-xs text-forge-muted">{title}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? 'Copied Markdown!' : 'Copy Markdown'}</span>
            </button>

            {toSafeHttpUrl(githubNewUrl) && (
              <a
                href={toSafeHttpUrl(githubNewUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3 text-xs font-semibold text-white transition hover:opacity-90"
              >
                <span>Open GitHub</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close GitHub issue modal"
              className="rounded-[3px] p-1.5 text-forge-muted transition hover:bg-forge-elevated hover:text-forge-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-forge-border bg-forge-bg px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="gh-api-token" className="text-forge-muted">
              GitHub Token (session-only):
            </label>
            <input
              id="gh-api-token"
              type="password"
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              placeholder="ghp_... (optional if server GITHUB_TOKEN is set)"
              className="h-8 min-w-[240px] flex-1 rounded-[4px] border border-forge-border bg-forge-surface px-2.5 text-xs text-forge-ink outline-none focus:border-forge-accent"
            />
            {project?.githubRepo && (
              <button
                type="button"
                onClick={handlePublishViaApi}
                disabled={publishing}
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-emerald-700/40 bg-emerald-500/15 px-3 font-medium text-emerald-800 transition hover:bg-emerald-500/25 disabled:opacity-60 dark:text-emerald-200"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{publishing ? 'Creating...' : 'Create Issue via API'}</span>
              </button>
            )}
          </div>
          {publishResult && (
            <div
              className={`mt-2 flex items-center justify-between rounded-[4px] border px-2.5 py-1.5 ${
                publishResult.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span>{publishResult.text}</span>
              {toSafeHttpUrl(publishResult.url) && (
                <a
                  href={toSafeHttpUrl(publishResult.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  View Issue
                </a>
              )}
            </div>
          )}
        </div>

        <div className="code-surface max-h-[62vh] overflow-auto p-4">
          <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-200">
            {markdown}
          </pre>
        </div>
      </div>
    </div>
  );
}
