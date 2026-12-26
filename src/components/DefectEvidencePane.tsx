import { useState } from 'react';
import { toSafeHttpUrl } from '../lib/safeUrl';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  GitPullRequest,
  Github,
  Lightbulb,
  MessageSquare,
  RotateCw,
  Send,
  Share2,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { replaySingleDefectInSandbox } from '../engine/browserRunner';
import type { FastDefectReplayResult } from '../engine/playwrightRunner';
import { replaySingleDefectRemotely } from '../engine/remoteWorkerClient';
import { dispatchSlackAlert, formatSlackAlertText } from '../engine/slackNotifier';
import { trackProductEvent } from '../engine/telemetryEvents';
import { isFeatureEnabled } from '../lib/featureFlags';
import type {
  DefectDisposition,
  DetectedDefect,
  FixProposal,
  PlaywrightScript,
  Project,
  ShareExpiryPreset,
  TestRun,
} from '../types';

interface DefectEvidencePaneProps {
  run: TestRun;
  activeDefect: DetectedDefect | null;
  activeScript?: PlaywrightScript;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  onOpenCodeModal: (script: PlaywrightScript) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
  onNotify?: (title: string, detail?: string) => void;
  onApproveBaseline?: (defect: DetectedDefect) => Promise<void> | void;
  onRejectBaseline?: (defect: DetectedDefect) => Promise<void> | void;
  onOpenFixPr?: (defect: DetectedDefect, proposal: FixProposal) => Promise<void> | void;
  onDispositionDefect?: (
    defect: DetectedDefect,
    disposition: DefectDisposition
  ) => Promise<void> | void;
  onCreateShareLink?: (
    defect: DetectedDefect,
    expiryPreset: ShareExpiryPreset,
    script?: PlaywrightScript
  ) => Promise<{ id: string; shareUrl: string; expiresAt: string }>;
  onRevokeShareLink?: (shareId: string) => Promise<void> | void;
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
  onApproveBaseline,
  onRejectBaseline,
  onOpenFixPr,
  onDispositionDefect,
  onCreateShareLink,
  onRevokeShareLink,
}: DefectEvidencePaneProps) {
  const [copiedSlack, setCopiedSlack] = useState(false);
  const [copiedField, setCopiedField] = useState<'locator' | 'fix' | 'diff' | 'share' | null>(null);
  const [slackStatus, setSlackStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [sendingSlack, setSendingSlack] = useState(false);
  const [replayingDefect, setReplayingDefect] = useState(false);
  const [openingFixPr, setOpeningFixPr] = useState(false);
  const [dispositionBusy, setDispositionBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareExpiry, setShareExpiry] = useState<ShareExpiryPreset>('7d');
  const [shareBusy, setShareBusy] = useState(false);
  const [createdShare, setCreatedShare] = useState<{
    id: string;
    shareUrl: string;
    expiresAt: string;
  } | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [baselineDecision, setBaselineDecision] = useState<'approved' | 'rejected' | null>(null);
  const [fastReplayState, setFastReplayState] = useState<{
    defectId: string;
    result: FastDefectReplayResult;
  } | null>(null);
  const fixPatchesEnabled = isFeatureEnabled('FF_FIX_PATCHES');
  const shareEnabled = isFeatureEnabled('FF_SHARE');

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

  const handleCopyText = async (
    field: 'locator' | 'fix' | 'diff' | 'share',
    value: string,
    label: string
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      onNotify?.(`Copied ${label}`, value);
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const handleOpenFixPrAction = async (proposal: FixProposal) => {
    if (!activeDefect) return;
    if (!onOpenFixPr) {
      onNotify?.('Fix Patch Diff Ready', 'Copy the unified diff or connect GitHub App writes.');
      return;
    }
    setOpeningFixPr(true);
    try {
      await onOpenFixPr(activeDefect, proposal);
    } finally {
      setOpeningFixPr(false);
    }
  };

  const handleCreateShare = async () => {
    if (!activeDefect) return;
    setShareBusy(true);
    setShareError(null);
    try {
      if (onCreateShareLink) {
        const res = await onCreateShareLink(activeDefect, shareExpiry, activeScript);
        setCreatedShare(res);
      } else {
        const base = project?.remoteWorkerUrl?.trim().replace(/\/+$/, '') || '';
        const res = await fetch(`${base}/api/share`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project?.id || run.projectId,
            defect: activeDefect,
            script: activeScript,
            expiryPreset: shareExpiry,
            shareBaseUrl: typeof window !== 'undefined' ? window.location.origin : '',
          }),
        });
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || `Share creation failed (HTTP ${res.status})`);
        }
        const data = (await res.json()) as { id: string; shareUrl: string; expiresAt: string };
        setCreatedShare(data);
      }
      onNotify?.('Share Link Created', 'Copy now: raw tokens are shown only once.');
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Unable to create share link.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeShare = async () => {
    if (!createdShare) return;
    setShareBusy(true);
    try {
      if (onRevokeShareLink) {
        await onRevokeShareLink(createdShare.id);
      } else {
        const base = project?.remoteWorkerUrl?.trim().replace(/\/+$/, '') || '';
        await fetch(`${base}/api/share/${encodeURIComponent(createdShare.id)}/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: project?.id || run.projectId }),
        });
      }
      setCreatedShare(null);
      onNotify?.('Share Link Revoked', 'Subsequent visits return 404 immediately.');
    } finally {
      setShareBusy(false);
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
        run.status === 'COVERAGE_INCOMPLETE' ? (
          <div className="flex h-full flex-col justify-center rounded-[4px] border border-amber-700/35 bg-amber-500/[0.06] p-5 text-left">
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              <span className="h-2 w-2 bg-amber-500" />
              <span>Coverage Incomplete</span>
            </div>
            <h3 className="mt-2 font-display text-lg font-semibold text-forge-ink">
              Blind Spots Prevented Full Verification
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-forge-muted">
              Zero defects triggered on reachable nodes, but coverage gaps occurred during this run
              so it was not marked as a clean pass.
            </p>
            {run.coverageGaps && run.coverageGaps.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-t border-amber-700/20 pt-2.5 text-[11px] text-forge-ink">
                {run.coverageGaps.slice(0, 5).map((gap, idx) => (
                  <li key={`${gap.type}-${idx}`} className="font-mono">
                    [{gap.type}] {gap.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center rounded-[4px] border border-emerald-700/30 bg-emerald-500/[0.04] p-6 text-center">
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
              <span className="h-2 w-2 bg-forge-passed" />
              <span>Verification Clear</span>
            </div>
            <h3 className="mt-3 font-display text-lg font-semibold text-forge-ink">
              All User Flows Healthy
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-forge-muted">
              Zero unhandled console exceptions, HTTP 4xx/5xx failures, dead-end CTAs, or visual
              overlaps were verified during this browser crawl.
            </p>
          </div>
        )
      ) : (
        <div className="space-y-3.5">
          {/* Status Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {activeDefect.suppressedByPolicy ? (
              <span className="badge-warning">
                <ShieldAlert className="h-3.5 w-3.5" />
                MUTED ({activeDefect.disposition || 'policy'})
              </span>
            ) : activeDefect.verificationStatus === 'VERIFIED_DEFECT' ? (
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
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-forge-muted">
              {activeDefect.type} · {activeDefect.severity}
            </span>
          </div>

          {/* Error Evidence Banner */}
          <div className="rounded-[4px] border border-rose-700/35 bg-rose-500/[0.08] p-3.5">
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
              {typeof activeDefect.flakeScore === 'number' && (
                <div className="tabular-metrics">
                  <span className="text-forge-muted">Route Stability: </span>
                  <span className="font-mono text-forge-ink">
                    Wilson {(activeDefect.flakeScore * 100).toFixed(1)}% (n ={' '}
                    {activeDefect.flakeSampleSize ?? 0} runs)
                  </span>
                </div>
              )}
            </div>

            {(activeDefect.visualBaselineStatus || activeDefect.baselineScreenshotUrl) && (
              <div className="mt-3 rounded-[4px] border border-forge-border bg-forge-surface p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-forge-ink">
                    Locked Visual Baseline ({activeDefect.visualBaselineStatus || 'candidate'})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await onApproveBaseline?.(activeDefect);
                        setBaselineDecision('approved');
                        onNotify?.(
                          'Baseline approved',
                          activeDefect.routeKey || activeDefect.pageUrl
                        );
                      }}
                      className="btn-press rounded-[3px] border border-emerald-700/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-500/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-forge-accent dark:text-emerald-300"
                    >
                      Approve baseline
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await onRejectBaseline?.(activeDefect);
                        setBaselineDecision('rejected');
                        onNotify?.(
                          'Baseline rejected',
                          activeDefect.routeKey || activeDefect.pageUrl
                        );
                      }}
                      className="btn-press rounded-[3px] border border-rose-700/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-500/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-forge-accent dark:text-rose-300"
                    >
                      Reject
                    </button>
                  </div>
                </div>
                {baselineDecision && (
                  <p className="mt-1.5 text-[11px] font-medium text-forge-muted">
                    Status updated:{' '}
                    <span className="font-mono text-forge-ink">{baselineDecision}</span>
                  </p>
                )}
                {(activeDefect.baselineScreenshotUrl ||
                  activeDefect.snapshots[0]?.heatmapDataUrl) && (
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {activeDefect.baselineScreenshotUrl && (
                      <div className="overflow-hidden rounded border border-forge-border bg-forge-bg p-1">
                        <div className="mb-1 text-[10px] font-medium text-forge-muted">
                          Approved
                        </div>
                        <img
                          src={activeDefect.baselineScreenshotUrl}
                          alt="Approved baseline screenshot"
                          width={1366}
                          height={900}
                          loading="lazy"
                          decoding="async"
                          className="max-h-28 w-full object-contain"
                        />
                      </div>
                    )}
                    {activeDefect.snapshots[0]?.heatmapDataUrl && (
                      <div className="overflow-hidden rounded border border-forge-border bg-forge-bg p-1">
                        <div className="mb-1 text-[10px] font-medium text-forge-muted">
                          Diff Heatmap
                        </div>
                        <img
                          src={activeDefect.snapshots[0].heatmapDataUrl}
                          alt="Masked visual regression heatmap"
                          width={1366}
                          height={900}
                          loading="lazy"
                          decoding="async"
                          className="max-h-28 w-full object-contain"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeDefect.stackTrace && (
              <pre className="code-surface mt-3 max-h-32 overflow-auto rounded-[3px] border border-forge-border p-2.5 font-mono text-[11px] leading-relaxed text-rose-200">
                {activeDefect.stackTrace}
              </pre>
            )}
          </div>

          {/* Root-Cause Forensics (Primary Triage Intelligence) */}
          {activeDefect.rootCause && (
            <div className="rounded-[4px] border border-emerald-700/35 bg-emerald-500/[0.06] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 font-semibold text-forge-ink">
                  <Lightbulb className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Root Cause: {activeDefect.rootCause.category}</span>
                </p>
                <span className="tabular-metrics rounded-[3px] bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                  {activeDefect.rootCause.confidenceScore}% Confidence
                </span>
              </div>
              <p className="mt-1.5 leading-relaxed text-forge-muted">
                {activeDefect.rootCause.suspectedCause}
              </p>
              <div className="mt-2 flex items-start justify-between gap-2 rounded-[3px] border border-forge-border bg-forge-surface px-2.5 py-2 font-mono text-[11px] leading-relaxed text-forge-ink">
                <span>
                  <strong>Suggested Fix:</strong> {activeDefect.rootCause.suggestedFix}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText('fix', activeDefect.rootCause!.suggestedFix, 'Suggested Fix')
                  }
                  aria-label="Copy suggested fix"
                  className="btn-press inline-flex shrink-0 items-center gap-1 rounded-[3px] border border-forge-border bg-forge-bg px-1.5 py-0.5 font-sans text-[10px] font-medium text-forge-muted hover:text-forge-ink"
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
                : 'Occurred once during exploration and did not reproduce across isolated replays; suppressed from regression failures.'}
            </p>
            {activeDefect.healedToLocator && activeDefect.healedFromLocator && (
              <div className="mt-2 flex items-start gap-1.5 rounded-[3px] border border-amber-700/30 bg-amber-500/10 p-2 text-amber-800 dark:text-amber-300">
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
              <div className="mt-2 flex items-start gap-1.5 rounded-[3px] border border-sky-700/30 bg-sky-500/10 p-2 text-sky-800 dark:text-sky-300">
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
              className={`rounded-[4px] border px-3 py-2 text-xs ${
                visibleFastReplay.reproduced
                  ? 'border-rose-700/35 bg-rose-500/10 text-rose-800 dark:text-rose-300'
                  : 'border-emerald-700/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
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
              className={`rounded-[4px] border px-3 py-2 text-xs ${
                slackStatus.ok
                  ? 'border-emerald-700/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'border-rose-700/35 bg-rose-500/10 text-rose-800 dark:text-rose-300'
              }`}
            >
              {slackStatus.text}
            </div>
          )}

          {fixPatchesEnabled && activeDefect.fixProposal && (
            <div className="rounded-[4px] border border-forge-border bg-forge-elevated p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-forge-ink">
                  <GitPullRequest className="h-3.5 w-3.5 text-forge-accent" />
                  <span>
                    Verified Patch Proposal ({activeDefect.fixProposal.strategy}
                    {activeDefect.fixProposal.templateId
                      ? ` · ${activeDefect.fixProposal.templateId}`
                      : ''}
                    )
                  </span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] tabular-metrics text-forge-muted">
                  <span>{activeDefect.fixProposal.files.join(', ')}</span>
                  <span>
                    {activeDefect.fixProposal.linesChanged}{' '}
                    {activeDefect.fixProposal.linesChanged === 1 ? 'line' : 'lines'}
                  </span>
                  <span
                    className={`rounded-[3px] border px-1.5 py-0.5 ${
                      activeDefect.fixProposal.reverifyStatus === 'passed'
                        ? 'border-emerald-700/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                        : 'border-forge-border bg-forge-surface text-forge-muted'
                    }`}
                  >
                    {activeDefect.fixProposal.reverifyStatus === 'passed'
                      ? 'Verified fix'
                      : activeDefect.fixProposal.reverifyStatus === 'skipped'
                        ? 'Re-verify skipped'
                        : 'Apply check: ' + activeDefect.fixProposal.applyCheck}
                  </span>
                </div>
              </div>

              {activeDefect.fixProposal.missingPermissionsReason && (
                <p className="mt-2 rounded-[3px] border border-amber-700/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                  {activeDefect.fixProposal.missingPermissionsReason}
                </p>
              )}

              <pre className="mt-2.5 max-h-40 overflow-x-auto rounded-[3px] border border-forge-border bg-forge-surface p-2.5 font-mono text-[11px] text-forge-ink">
                {activeDefect.fixProposal.diff}
              </pre>

              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleCopyText('diff', activeDefect.fixProposal!.diff, 'Unified Diff')
                  }
                  className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-surface px-2.5 text-xs font-medium text-forge-ink hover:border-forge-accent"
                >
                  {copiedField === 'diff' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedField === 'diff' ? 'Copied Diff' : 'Copy Diff'}</span>
                </button>

                {toSafeHttpUrl(activeDefect.fixProposal.prUrl) ? (
                  <a
                    href={toSafeHttpUrl(activeDefect.fixProposal.prUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3 text-xs font-semibold text-white hover:brightness-110"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    <span>View Fix PR</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={openingFixPr}
                    onClick={() => handleOpenFixPrAction(activeDefect.fixProposal!)}
                    className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    <span>{openingFixPr ? 'Opening Fix PR...' : 'Open Fix PR'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Triage Policy Disposition (Closed-Loop Learning) */}
          {onDispositionDefect && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-forge-border bg-forge-surface px-3 py-2 text-xs">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
                Signature Policy:{' '}
                <span className="text-forge-ink">{activeDefect.disposition || 'open'}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeDefect.suppressedByPolicy ? (
                  <button
                    type="button"
                    disabled={dispositionBusy}
                    onClick={async () => {
                      setDispositionBusy(true);
                      try {
                        await onDispositionDefect(activeDefect, 'open');
                      } finally {
                        setDispositionBusy(false);
                      }
                    }}
                    className="btn-press rounded-[3px] border border-forge-border bg-forge-elevated px-2 py-1 text-[11px] font-medium text-forge-ink hover:border-forge-accent disabled:opacity-60"
                  >
                    Reopen Blocker
                  </button>
                ) : (
                  <>
                    {(
                      [
                        { id: 'false_positive', label: 'False Positive' },
                        { id: 'third_party_noise', label: '3rd-Party Noise' },
                        { id: 'accepted_risk', label: 'Accept Risk' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={dispositionBusy}
                        onClick={async () => {
                          setDispositionBusy(true);
                          try {
                            await onDispositionDefect(activeDefect, opt.id);
                          } finally {
                            setDispositionBusy(false);
                          }
                        }}
                        className="btn-press rounded-[3px] border border-forge-border bg-forge-elevated px-2 py-1 text-[11px] font-medium text-forge-muted hover:border-forge-accent hover:text-forge-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent disabled:opacity-60"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-wrap gap-2 border-t border-forge-border pt-3">
            {activeScript && (
              <button
                type="button"
                onClick={() => onOpenCodeModal(activeScript)}
                className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3.5 text-xs font-semibold text-white hover:brightness-110"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Edit &amp; Export .spec.ts</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleFastReVerify}
              disabled={replayingDefect}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-sky-700/40 bg-sky-500/15 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-500/25 disabled:opacity-60 dark:text-sky-200"
            >
              <RotateCw className={`h-3.5 w-3.5 ${replayingDefect ? 'animate-spin' : ''}`} />
              <span>{replayingDefect ? 'Re-Verifying...' : 'Re-Verify Defect (<5s)'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenGitHubModal(activeDefect, activeScript)}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
            >
              <Github className="h-3.5 w-3.5" />
              <span>Create GitHub Issue</span>
            </button>

            {project?.slackWebhookUrl?.trim() && (
              <button
                type="button"
                onClick={handleSendSlackWebhook}
                disabled={sendingSlack}
                className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-emerald-700/40 bg-emerald-500/15 px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-500/25 disabled:opacity-60 dark:text-emerald-200"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sendingSlack ? 'Sending...' : 'Send Slack Alert'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopySlackAlert}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent"
            >
              {copiedSlack ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <MessageSquare className="h-3.5 w-3.5" />
              )}
              <span>{copiedSlack ? 'Copied Slack Alert!' : 'Copy Slack Alert'}</span>
            </button>

            {shareEnabled && (
              <button
                type="button"
                onClick={() => setShareOpen((prev) => !prev)}
                className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Share</span>
              </button>
            )}
          </div>

          {shareEnabled && shareOpen && (
            <div className="rounded-[4px] border border-forge-border bg-forge-elevated p-3 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-forge-ink">
                  Create Read-Only Share Replay Link
                </span>
                <div className="flex items-center gap-1.5">
                  {(['24h', '7d', '30d'] as ShareExpiryPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setShareExpiry(preset)}
                      aria-pressed={shareExpiry === preset}
                      className={`tabular-metrics btn-press h-7 rounded-[3px] border px-2 font-mono text-[11px] ${
                        shareExpiry === preset
                          ? 'border-forge-accent bg-forge-accent/15 text-forge-ink'
                          : 'border-forge-border bg-forge-surface text-forge-muted'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={shareBusy}
                    onClick={handleCreateShare}
                    className="btn-press h-7 rounded-[3px] bg-forge-accent px-2.5 text-[11px] font-semibold text-white hover:brightness-110 disabled:opacity-60"
                  >
                    {shareBusy ? 'Creating...' : 'Generate Link'}
                  </button>
                </div>
              </div>

              {shareError && (
                <p className="text-[11px] text-rose-700 dark:text-rose-300">{shareError}</p>
              )}

              {createdShare && (
                <div className="space-y-2 rounded-[4px] border border-emerald-700/35 bg-emerald-500/10 p-2.5">
                  <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-200">
                    Shown once · expires {new Date(createdShare.expiresAt).toLocaleString()}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={createdShare.shareUrl}
                      aria-label="Generated share replay URL"
                      className="h-8 min-w-0 flex-1 rounded-[3px] border border-forge-border bg-forge-surface px-2 font-mono text-[11px] text-forge-ink"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText('share', createdShare.shareUrl, 'Share Replay URL')
                      }
                      className="btn-press inline-flex h-8 items-center gap-1 rounded-[3px] border border-forge-border bg-forge-surface px-2.5 text-[11px] font-medium text-forge-ink"
                    >
                      {copiedField === 'share' ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedField === 'share' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={shareBusy}
                      onClick={handleRevokeShare}
                      className="btn-press h-8 rounded-[3px] border border-rose-700/40 bg-rose-500/15 px-2.5 text-[11px] font-medium text-rose-800 dark:text-rose-200"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
