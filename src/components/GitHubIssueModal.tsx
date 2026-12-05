import { useState } from 'react';
import { Check, Copy, ExternalLink, Github, X } from 'lucide-react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import type { DetectedDefect, PlaywrightScript, Project } from '../types';
import { buildGitHubIssueMarkdown } from '../utils/issueFormatter';

interface GitHubIssueModalProps {
  defect: DetectedDefect | null;
  project?: Project;
  script?: PlaywrightScript;
  onClose: () => void;
}

export function GitHubIssueModal({ defect, project, script, onClose }: GitHubIssueModalProps) {
  const [copied, setCopied] = useState(false);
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

        <div className="max-h-[70vh] overflow-auto bg-[#060910] p-4">
          <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-200">
            {markdown}
          </pre>
        </div>
      </div>
    </div>
  );
}
