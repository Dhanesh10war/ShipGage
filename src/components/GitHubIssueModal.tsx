import { useState } from 'react';
import { Check, Copy, ExternalLink, Github, Send, X } from 'lucide-react';
import { publishGitHubIssue } from '../engine/githubClient';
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

  const title = `[QAForge] ${defect.type}: ${defect.errorMessage.slice(0, 72)}`;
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="github-modal-title"
    >
      <div className="panel-surface flex w-full max-w-2xl flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Github className="h-4 w-4 text-slate-200" />
            <div>
              <h2 id="github-modal-title" className="text-sm font-semibold text-white">
                1-Click GitHub Issue Draft
              </h2>
              <p className="text-xs text-slate-400">{title}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-slate-200 transition hover:text-white"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? 'Copied Markdown!' : 'Copy Markdown'}</span>
            </button>

            {githubNewUrl && (
              <a
                href={githubNewUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white transition hover:bg-violet-500"
              >
                <span>Open GitHub</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close GitHub issue modal"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-forge-elevated hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-forge-border bg-forge-bg/50 px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="gh-api-token" className="text-slate-400">
              GitHub Token (session-only):
            </label>
            <input
              id="gh-api-token"
              type="password"
              value={githubToken}
              onChange={(e) => setGithubToken(e.target.value)}
              placeholder="ghp_... (optional if server GITHUB_TOKEN is set)"
              className="h-8 min-w-[240px] flex-1 rounded-lg border border-forge-border bg-forge-bg px-2.5 text-xs text-slate-100 outline-none focus:border-violet-500"
            />
            {project?.githubRepo && (
              <button
                type="button"
                onClick={handlePublishViaApi}
                disabled={publishing}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{publishing ? 'Creating...' : 'Create Issue via API'}</span>
              </button>
            )}
          </div>
          {publishResult && (
            <div
              className={`mt-2 flex items-center justify-between rounded-md border px-2.5 py-1.5 ${
                publishResult.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
              }`}
            >
              <span>{publishResult.text}</span>
              {publishResult.url && (
                <a
                  href={publishResult.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-white"
                >
                  View Issue
                </a>
              )}
            </div>
          )}
        </div>

        <div className="max-h-[62vh] overflow-auto bg-[#060910] p-4">
          <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-200">
            {markdown}
          </pre>
        </div>
      </div>
    </div>
  );
}
