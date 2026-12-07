import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Eye,
  Github,
  Lightbulb,
  MessageSquare,
  RotateCw,
  Send,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { replaySingleDefectInSandbox } from '../engine/browserRunner';
import type { FastDefectReplayResult } from '../engine/playwrightRunner';
import { replaySingleDefectRemotely } from '../engine/remoteWorkerClient';
import { dispatchSlackAlert, formatSlackAlertText } from '../engine/slackNotifier';
import { trackProductEvent } from '../engine/telemetryEvents';
import type { DetectedDefect, PlaywrightScript, Project, TestRun } from '../types';

interface DefectEvidencePaneProps {
  run: TestRun;
  activeDefect: DetectedDefect | null;
  activeScript?: PlaywrightScript;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  onOpenCodeModal: (script: PlaywrightScript) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
  onNotify?: (title: string, detail?: string) => void;
}

export function DefectEvidencePane({
  run,
  activeDefect,
  activeScript,
  project,
  playwrightBridgeAvailable = false,
  onOpenCodeModal,
  onOpenGitHubModal,
  onNotify,
}: DefectEvidencePaneProps) {
  const [copiedSlack, setCopiedSlack] = useState(false);
  const [copiedField, setCopiedField] = useState<'locator' | 'fix' | null>(null);
  const [slackStatus, setSlackStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingSlack, setSendingSlack] = useState(false);
  const [replayingDefect, setReplayingDefect] = useState(false);
  const [fastReplayState, setFastReplayState] = useState<{
    defectId: string;
    result: FastDefectReplayResult;
  } | null>(null);

  const visibleFastReplay =
    activeDefect && fastReplayState?.defectId === activeDefect.id ? fastReplayState.result : null;

  const handleFastReVerify = async () => {
    if (!activeDefect) return;
    setReplayingDefect(true);
    setFastReplayState(null);
    const targetProject: Project = project ?? {
      id: run.projectId,
      name: run.projectName,
      baseUrl: run.targetUrl,
      allowedDomains: [],
      destructiveActionsBlocked: true,
      createdAt: run.startedAt,
    };
    try {
      const canRemote = playwrightBridgeAvailable || Boolean(targetProject.remoteWorkerUrl?.trim());
      const res = canRemote
        ? await replaySingleDefectRemotely({
            project: targetProject,
            defect: activeDefect,
            playwrightBridgeAvailable,
            remoteWorkerUrl: targetProject.remoteWorkerUrl,
          })
        : targetProject.mockTargetId
          ? await replaySingleDefectInSandbox(targetProject, activeDefect)
          : {
              reproduced: activeDefect.verificationStatus === 'VERIFIED_DEFECT',
              durationMs: 0,
              message:
                'Targeted live re-verify requires either a Remote Worker URL, the local Playwright bridge, or a sandbox mock target.',
            };
      setFastReplayState({ defectId: activeDefect.id, result: res });
    } catch (err) {
      setFastReplayState({
        defectId: activeDefect.id,
        result: {
          reproduced: true,
          durationMs: 0,
          message: err instanceof Error ? err.message : 'Single-defect re-verify failed.',
        },
      });
    } finally {
      setReplayingDefect(false);
    }
  };

  const handleCopyText = async (field: 'locator' | 'fix', value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      onNotify?.(`Copied ${label}`, value);
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const handleCopySlackAlert = async () => {
    if (!activeDefect) return;
    const slackText = formatSlackAlertText(activeDefect, run.projectName);
    try {
      await navigator.clipboard.writeText(slackText);
      setCopiedSlack(true);
      trackProductEvent('slack_dispatched', { via: 'clipboard' });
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
      trackProductEvent('slack_dispatched', { via: res.via });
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
    <div className="p-4 sm:p-5 lg:col-span-5">
      {!activeDefect ? (
        <div className="flex h-full flex-col items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-6 text-center">
          <CheckCircle2 className="h-9 w-9 text-emerald-500" />
          <h3 className="mt-3 text-base font-semibold text-forge-ink">All User Flows Healthy</h3>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-forge-muted">
            Zero unhandled console exceptions, HTTP 4xx/5xx failures, dead-end CTAs, or visual
            overlaps were verified during this browser crawl.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Status Header */}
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
            <span className="rounded-md border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[11px] text-forge-muted">
              {activeDefect.type} · {activeDefect.severity}
            </span>
          </div>

          {/* Error Evidence Banner */}
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.08] p-3.5">
            <h3 className="text-sm font-semibold leading-snug text-rose-700 dark:text-rose-200">
              {activeDefect.errorMessage}
            </h3>
            <div className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 truncate">
                  <span className="text-forge-muted">Semantic Locator: </span>
                  <code className="font-mono text-forge-accent">{activeDefect.failingLocator}</code>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText('locator', activeDefect.failingLocator, 'Semantic Locator')
                  }
                  aria-label="Copy semantic locator"
                  className="btn-press inline-flex shrink-0 items-center gap-1 rounded border border-forge-border bg-forge-surface px-1.5 py-0.5 text-[10px] font-medium text-forge-muted hover:text-forge-ink"
                >
                  {copiedField === 'locator' ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedField === 'locator' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="truncate">
                <span className="text-forge-muted">Page URL: </span>
                <span className="font-mono text-forge-ink">{activeDefect.pageUrl}</span>
              </div>
              {activeDefect.httpStatus && (
                <div className="tabular-metrics truncate">
                  <span className="text-forge-muted">HTTP Status: </span>
                  <span className="font-mono font-semibold text-rose-600 dark:text-rose-300">
                    {activeDefect.httpStatus}
                  </span>{' '}
                  <span className="font-mono text-forge-ink">{activeDefect.endpointUrl}</span>
                </div>
              )}
              {activeDefect.visualEvidence && (
                <div className="tabular-metrics">
                  <span className="text-forge-muted">Visual Geometry: </span>
                  <span className="font-mono text-amber-700 dark:text-amber-300">
                    {activeDefect.visualEvidence.reason} @{' '}
                    {activeDefect.visualEvidence.viewport.width}x
                    {activeDefect.visualEvidence.viewport.height}
                  </span>
                </div>
              )}
            </div>

            {activeDefect.stackTrace && (
              <pre className="code-surface mt-3 max-h-32 overflow-auto rounded-lg border border-forge-border p-2.5 font-mono text-[11px] leading-relaxed text-rose-200">
                {activeDefect.stackTrace}
              </pre>
            )}
          </div>

          {/* Root-Cause Forensics (Primary Triage Intelligence) */}
          {activeDefect.rootCause && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.06] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 font-semibold text-forge-ink">
                  <Lightbulb className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Root Cause: {activeDefect.rootCause.category}</span>
                </p>
                <span className="tabular-metrics rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {activeDefect.rootCause.confidenceScore}% Confidence
                </span>
              </div>
              <p className="mt-1.5 leading-relaxed text-forge-muted">
                {activeDefect.rootCause.suspectedCause}
              </p>
              <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-forge-border/90 bg-forge-surface/90 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-forge-ink">
                <span>
                  <strong>Suggested Fix:</strong> {activeDefect.rootCause.suggestedFix}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText('fix', activeDefect.rootCause!.suggestedFix, 'Suggested Fix')
                  }
                  aria-label="Copy suggested fix"
                  className="btn-press inline-flex shrink-0 items-center gap-1 rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-sans text-[10px] font-medium text-forge-muted hover:text-forge-ink"
                >
                  {copiedField === 'fix' ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedField === 'fix' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Selector Verification & Backup Locators */}
          <div className="panel-inset p-3 text-xs">
            <p className="font-semibold text-forge-ink">Verification &amp; Selector Rationale</p>
            <p className="mt-1 leading-relaxed text-forge-muted">
              {activeDefect.verificationStatus === 'VERIFIED_DEFECT'
                ? `Reproduced identically across ${activeDefect.reproductionCount} isolated browser contexts. Synthesized test targets semantic ARIA roles rather than CSS classes.`
                : 'Occurred once during exploration and did not reproduce across isolated replays — suppressed from regression failures.'}
            </p>
            {activeDefect.healedToLocator && activeDefect.healedFromLocator && (
              <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-800 dark:text-amber-300">
                <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>Selector Self-Healed:</strong> Switched from{' '}
                  <code className="font-mono">{activeDefect.healedFromLocator}</code> to{' '}
                  <code className="font-mono">{activeDefect.healedToLocator}</code>.
                </span>
              </div>
            )}
            {activeDefect.fallbackLocators && activeDefect.fallbackLocators.length > 0 && (
              <p className="mt-2 text-[11px] text-forge-muted">
                <strong>Backup Locators:</strong>{' '}
                {activeDefect.fallbackLocators.slice(0, 3).map((loc, i) => (
                  <code key={loc} className="mr-1.5 font-mono text-forge-ink">
                    {loc}
                    {i < Math.min(2, activeDefect.fallbackLocators!.length - 1) ? ',' : ''}
                  </code>
                ))}
              </p>
            )}
            {activeDefect.geminiVisionReport && (
              <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 p-2 text-sky-700 dark:text-sky-300">
                <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>Vision Inspection (Advisory):</strong> {activeDefect.geminiVisionReport}
                </span>
              </div>
            )}
          </div>

          {/* Reproduction Steps */}
          <div>
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
              Reproduction Steps
            </h4>
            <ol className="space-y-1.5 text-xs">
              {activeDefect.reproductionSteps.length > 0 ? (
                activeDefect.reproductionSteps.map((st, idx) => (
                  <li
                    key={`${st.stepIndex}-${idx}`}
                    className="panel-inset flex items-start gap-2 px-3 py-2"
                  >
                    <span className="tabular-metrics font-mono text-forge-muted">
                      {st.stepIndex}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold uppercase text-forge-accent">
                        {st.actionType}
                      </span>{' '}
                      <code className="font-mono text-forge-ink">{st.targetLocator}</code>
                      {st.inputValue && (
                        <span className="ml-1.5 font-mono text-emerald-700 dark:text-emerald-300">
                          &quot;{st.inputValue}&quot;
                        </span>
                      )}
                    </div>
                  </li>
                ))
              ) : (
                <li className="panel-inset px-3 py-2 text-forge-muted">
                  Transient event could not be reproduced cleanly on replay.
                </li>
              )}
            </ol>
          </div>

          {visibleFastReplay && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                visibleFastReplay.reproduced
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <span className="font-semibold">
                {visibleFastReplay.reproduced ? 'Still Reproducing' : 'Resolved'}
              </span>{' '}
              ({visibleFastReplay.durationMs}ms): {visibleFastReplay.message}
              {visibleFastReplay.healedToLocator && (
                <span className="ml-1 font-mono text-[11px]">
                  (Healed locator: {visibleFastReplay.healedToLocator})
                </span>
              )}
            </div>
          )}

          {slackStatus && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                slackStatus.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {slackStatus.text}
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-wrap gap-2 border-t border-forge-border/80 pt-3">
            {activeScript && (
              <button
                type="button"
                onClick={() => onOpenCodeModal(activeScript)}
                className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg bg-forge-accent px-3.5 text-xs font-semibold text-white shadow-sm hover:brightness-110"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Edit &amp; Export .spec.ts</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleFastReVerify}
              disabled={replayingDefect}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 text-xs font-semibold text-sky-700 hover:bg-sky-500/25 disabled:opacity-60 dark:text-sky-200"
            >
              <RotateCw className={`h-3.5 w-3.5 ${replayingDefect ? 'animate-spin' : ''}`} />
              <span>{replayingDefect ? 'Re-Verifying...' : 'Re-Verify Defect (<5s)'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenGitHubModal(activeDefect, activeScript)}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
            >
              <Github className="h-3.5 w-3.5" />
              <span>Create GitHub Issue</span>
            </button>

            {project?.slackWebhookUrl?.trim() && (
              <button
                type="button"
                onClick={handleSendSlackWebhook}
                disabled={sendingSlack}
                className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-600/40 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-700 hover:bg-emerald-500/25 disabled:opacity-60 dark:text-emerald-200"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sendingSlack ? 'Sending...' : 'Send Slack Alert'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopySlackAlert}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
            >
              {copiedSlack ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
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
