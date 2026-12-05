import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Github,
  MessageSquare,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { dispatchSlackAlert, formatSlackAlertText } from '../engine/slackNotifier';
import type { DetectedDefect, PlaywrightScript, Project, TestRun } from '../types';

interface DefectEvidencePaneProps {
  run: TestRun;
  activeDefect: DetectedDefect | null;
  activeScript?: PlaywrightScript;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  onOpenCodeModal: (script: PlaywrightScript) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
}

export function DefectEvidencePane({
  run,
  activeDefect,
  activeScript,
  project,
  playwrightBridgeAvailable = false,
  onOpenCodeModal,
  onOpenGitHubModal,
}: DefectEvidencePaneProps) {
  const [copiedSlack, setCopiedSlack] = useState(false);
  const [slackStatus, setSlackStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingSlack, setSendingSlack] = useState(false);

  const handleCopySlackAlert = async () => {
    if (!activeDefect) return;
    const slackText = formatSlackAlertText(activeDefect, run.projectName);
    try {
      await navigator.clipboard.writeText(slackText);
      setCopiedSlack(true);
      setTimeout(() => setCopiedSlack(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleSendSlackWebhook = async () => {
    if (!activeDefect) return;
    setSendingSlack(true);
    setSlackStatus(null);
    try {
      const res = await dispatchSlackAlert({
        defect: activeDefect,
        project,
        playwrightBridgeAvailable,
      });
      setSlackStatus({ ok: res.dispatched, text: res.message });
    } catch (err) {
      setSlackStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to dispatch Slack webhook.',
      });
    } finally {
      setSendingSlack(false);
    }
  };

  return (
    <div className="p-5 lg:col-span-5">
      {!activeDefect ? (
        <div className="flex h-full flex-col items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-6 text-center">
          <CheckCircle2 className="h-10 w-10 text-emerald-400" />
          <h3 className="mt-3 text-base font-semibold text-white">All User Flows Healthy</h3>
          <p className="mt-1 max-w-sm text-xs text-slate-400">
            Zero unhandled console exceptions, HTTP 4xx/5xx failures, dead-end CTAs, or visual
            overlaps were verified during this autonomous crawl.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {activeDefect.verificationStatus === 'VERIFIED_DEFECT' ? (
              <span className="badge-failed">
                <AlertTriangle className="h-3.5 w-3.5" />
                VERIFIED_DEFECT ({activeDefect.reproductionCount}/2 Replays)
              </span>
            ) : (
              <span className="badge-warning">
                <ShieldAlert className="h-3.5 w-3.5" />
                INTERMITTENT_WARNING (Flaky Blocked)
              </span>
            )}
            <span className="rounded border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[11px] text-slate-300">
              {activeDefect.type} · {activeDefect.severity}
            </span>
          </div>

          <div className="rounded-xl border border-rose-500/25 bg-rose-950/15 p-3.5">
            <h3 className="text-sm font-semibold text-rose-200">{activeDefect.errorMessage}</h3>
            <div className="mt-2.5 space-y-1.5 text-xs">
              <div>
                <span className="text-slate-400">Failing Semantic Locator: </span>
                <code className="font-mono text-violet-300">{activeDefect.failingLocator}</code>
              </div>
              <div>
                <span className="text-slate-400">Page URL: </span>
                <span className="font-mono text-slate-200">{activeDefect.pageUrl}</span>
              </div>
              {activeDefect.httpStatus && (
                <div>
                  <span className="text-slate-400">HTTP Status: </span>
                  <span className="font-mono font-semibold text-rose-300">
                    {activeDefect.httpStatus}
                  </span>{' '}
                  <span className="font-mono text-slate-300">{activeDefect.endpointUrl}</span>
                </div>
              )}
              {activeDefect.visualEvidence && (
                <div>
                  <span className="text-slate-400">Visual Geometry: </span>
                  <span className="font-mono text-amber-300">
                    {activeDefect.visualEvidence.reason} @{' '}
                    {activeDefect.visualEvidence.viewport.width}x
                    {activeDefect.visualEvidence.viewport.height}
                  </span>
                </div>
              )}
            </div>

            {activeDefect.stackTrace && (
              <pre className="mt-3 max-h-36 overflow-auto rounded-lg border border-forge-border bg-[#060910] p-2.5 font-mono text-[11px] leading-relaxed text-rose-200">
                {activeDefect.stackTrace}
              </pre>
            )}
          </div>

          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Reproduction Steps
            </h4>
            <ol className="space-y-1.5 text-xs">
              {activeDefect.reproductionSteps.length > 0 ? (
                activeDefect.reproductionSteps.map((st, idx) => (
                  <li
                    key={`${st.stepIndex}-${idx}`}
                    className="flex items-start gap-2 rounded-lg border border-forge-border bg-forge-bg/60 px-3 py-2"
                  >
                    <span className="font-mono text-slate-400">{st.stepIndex}.</span>
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold uppercase text-violet-300">
                        {st.actionType}
                      </span>{' '}
                      <code className="font-mono text-slate-200">{st.targetLocator}</code>
                      {st.inputValue && (
                        <span className="ml-1.5 font-mono text-emerald-300">
                          &quot;{st.inputValue}&quot;
                        </span>
                      )}
                    </div>
                  </li>
                ))
              ) : (
                <li className="rounded-lg border border-forge-border bg-forge-bg/60 px-3 py-2 text-slate-400">
                  Transient event could not be reproduced cleanly on replay.
                </li>
              )}
            </ol>
          </div>

          {slackStatus && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                slackStatus.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {slackStatus.text}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {activeScript && (
              <button
                type="button"
                onClick={() => onOpenCodeModal(activeScript)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-xs font-semibold text-white transition hover:bg-violet-500"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Export .spec.ts</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onOpenGitHubModal(activeDefect, activeScript)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3.5 text-xs font-medium text-slate-100 transition hover:border-slate-500"
            >
              <Github className="h-3.5 w-3.5" />
              <span>Create GitHub Issue</span>
            </button>

            {project?.slackWebhookUrl?.trim() && (
              <button
                type="button"
                onClick={handleSendSlackWebhook}
                disabled={sendingSlack}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sendingSlack ? 'Sending...' : 'Send Slack Alert'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopySlackAlert}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3.5 text-xs font-medium text-slate-200 transition hover:border-slate-500"
            >
              {copiedSlack ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5" />
              )}
              <span>{copiedSlack ? 'Copied Slack Alert!' : 'Copy Slack Alert'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
