import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Github,
  MessageSquare,
  Pause,
  Play,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import type {
  ActionStep,
  DetectedDefect,
  PlaywrightScript,
  Project,
  SnapshotFrame,
  TestRun,
} from '../types';

interface DefectInspectorProps {
  run: TestRun | null;
  project?: Project;
  onOpenCodeModal: (script: PlaywrightScript) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
}

function StepBadge({ actionType }: { actionType: ActionStep['actionType'] }) {
  const styles: Record<ActionStep['actionType'], string> = {
    goto: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    fill: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    select: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    click: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    wait: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    assert: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  };
  return (
    <span
      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${styles[actionType]}`}
    >
      {actionType}
    </span>
  );
}

function SnapshotCard({
  label,
  snapshot,
  summaryFallback,
}: {
  label: 'Before' | 'After';
  snapshot?: SnapshotFrame;
  summaryFallback: string;
}) {
  return (
    <div className="rounded-lg border border-forge-border bg-forge-bg/80 p-3">
      <div className="mb-2 flex items-center justify-between text-[11px]">
        <span className="font-semibold uppercase tracking-wider text-slate-400">
          {label} State Snapshot
        </span>
        {snapshot && (
          <span className="font-mono text-slate-500">
            {snapshot.viewport.width}x{snapshot.viewport.height} · #{snapshot.domSignature}
          </span>
        )}
      </div>

      <p className="text-xs text-slate-200">{snapshot?.domSummary ?? summaryFallback}</p>

      {snapshot?.highlightedBox && (
        <div className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 font-mono text-[11px] text-rose-300">
          Highlighted Box: x={snapshot.highlightedBox.x}, y={snapshot.highlightedBox.y}, w=
          {snapshot.highlightedBox.width}, h={snapshot.highlightedBox.height}
        </div>
      )}

      {snapshot && snapshot.consoleEvents.length > 0 && (
        <div className="mt-2 space-y-1">
          {snapshot.consoleEvents.slice(-2).map((evt, idx) => (
            <div
              key={idx}
              className="rounded border border-rose-500/30 bg-rose-950/30 px-2 py-1 font-mono text-[11px] text-rose-300"
            >
              [console.{evt.level}] {evt.message}
            </div>
          ))}
        </div>
      )}

      {snapshot && snapshot.networkEvents.length > 0 && (
        <div className="mt-2 space-y-1">
          {snapshot.networkEvents.slice(-2).map((net, idx) => (
            <div
              key={idx}
              className={`rounded border px-2 py-1 font-mono text-[11px] ${
                net.status >= 400
                  ? 'border-rose-500/30 bg-rose-950/30 text-rose-300'
                  : 'border-emerald-500/20 bg-emerald-950/20 text-emerald-300'
              }`}
            >
              {net.method} {net.url} → HTTP {net.status}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DefectInspector({
  run,
  project,
  onOpenCodeModal,
  onOpenGitHubModal,
}: DefectInspectorProps) {
  const [selectedDefectIdx, setSelectedDefectIdx] = useState(0);
  const [stepCursor, setStepCursor] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [copiedSlack, setCopiedSlack] = useState(false);

  const defects = run?.defects ?? [];
  const activeDefect = defects[selectedDefectIdx] ?? defects[0] ?? null;

  const timelineSteps = useMemo(() => {
    if (activeDefect && activeDefect.reproductionSteps.length > 0) {
      return activeDefect.reproductionSteps;
    }
    return run?.steps ?? [];
  }, [activeDefect, run]);

  const effectiveCursor =
    stepCursor === null
      ? Math.max(0, timelineSteps.length - 1)
      : Math.min(stepCursor, Math.max(0, timelineSteps.length - 1));

  useEffect(() => {
    if (!isPlaying || timelineSteps.length <= 1) return;
    const timer = setInterval(() => {
      setStepCursor((prev) => {
        const current = prev ?? Math.max(0, timelineSteps.length - 1);
        if (current >= timelineSteps.length - 1) {
          setIsPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 950);
    return () => clearInterval(timer);
  }, [isPlaying, timelineSteps.length]);

  if (!run) {
    return (
      <section className="panel-surface p-8 text-center text-sm text-slate-400">
        Select a test run above to inspect action breadcrumbs and defects.
      </section>
    );
  }

  const currentStep = timelineSteps[effectiveCursor] ?? null;
  const activeScript = activeDefect
    ? run.scripts.find((s) => s.defectId === activeDefect.id || s.id === activeDefect.scriptId)
    : undefined;

  const handleCopySlackAlert = async () => {
    if (!activeDefect) return;
    const slackText = `*[QAForge Alert]* ${activeDefect.verificationStatus} (${activeDefect.severity}) on *${run.projectName}*\n• Error: \`${activeDefect.errorMessage}\`\n• Locator: \`${activeDefect.failingLocator}\`\n• URL: ${activeDefect.pageUrl}`;
    try {
      await navigator.clipboard.writeText(slackText);
      setCopiedSlack(true);
      setTimeout(() => setCopiedSlack(false), 1800);
    } catch {
      // Ignore clipboard unavailability
    }
  };

  return (
    <section aria-label="Split-Screen Defect Inspector" className="panel-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Split-Screen Defect Inspector —{' '}
            <span className="font-mono text-violet-300">{run.id}</span>
          </h2>
          <p className="text-xs text-slate-400">
            {run.projectName} · {run.pagesCrawledCount} state(s) mapped · {run.actionsExecutedCount}{' '}
            step(s) executed
          </p>
        </div>

        {defects.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {defects.map((def, idx) => (
              <button
                key={def.id}
                type="button"
                onClick={() => {
                  setSelectedDefectIdx(idx);
                  setStepCursor(null);
                  setIsPlaying(false);
                }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  idx === selectedDefectIdx
                    ? 'border-violet-500 bg-violet-600/20 text-white'
                    : 'border-forge-border bg-forge-bg text-slate-400 hover:text-slate-200'
                }`}
              >
                {def.type} ({def.verificationStatus === 'VERIFIED_DEFECT' ? 'Verified' : 'Flaky'})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 55% Left Pane / 45% Right Pane split */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left Pane (~58% / 7 cols) */}
        <div className="border-b border-forge-border p-5 lg:col-span-7 lg:border-b-0 lg:border-r">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Action Step Timeline Scrubber
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Previous step"
                disabled={effectiveCursor <= 0}
                onClick={() => setStepCursor(Math.max(0, effectiveCursor - 1))}
                className="rounded-md border border-forge-border bg-forge-bg p-1.5 text-slate-300 transition hover:text-white disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
                disabled={timelineSteps.length <= 1}
                onClick={() => {
                  if (!isPlaying && effectiveCursor >= timelineSteps.length - 1) {
                    setStepCursor(0);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:text-white disabled:opacity-40"
              >
                {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                <span>{isPlaying ? 'Pause' : 'Replay'}</span>
              </button>
              <button
                type="button"
                aria-label="Next step"
                disabled={effectiveCursor >= timelineSteps.length - 1}
                onClick={() =>
                  setStepCursor(Math.min(timelineSteps.length - 1, effectiveCursor + 1))
                }
                className="rounded-md border border-forge-border bg-forge-bg p-1.5 text-slate-300 transition hover:text-white disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {timelineSteps.length > 0 ? (
            <>
              <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
                {timelineSteps.map((st, idx) => (
                  <button
                    key={`${st.stepIndex}-${idx}`}
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setStepCursor(idx);
                    }}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                      idx === effectiveCursor
                        ? 'border-violet-500 bg-violet-600/20 text-white'
                        : 'border-forge-border bg-forge-bg text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span className="font-mono text-[11px] text-slate-400">{st.stepIndex}.</span>
                    <StepBadge actionType={st.actionType} />
                    <span className="max-w-[130px] truncate">{st.targetLabel}</span>
                  </button>
                ))}
              </div>

              {currentStep && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-forge-border bg-forge-bg/60 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StepBadge actionType={currentStep.actionType} />
                        <code className="font-mono text-violet-300">
                          {currentStep.targetLocator}
                        </code>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        {currentStep.durationMs}ms · {currentStep.urlAfter}
                      </span>
                    </div>
                    {currentStep.inputValue && (
                      <p className="mt-1.5 font-mono text-[11px] text-emerald-300">
                        Synthetic Input: &quot;{currentStep.inputValue}&quot;
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <SnapshotCard
                      label="Before"
                      snapshot={currentStep.snapshotBefore}
                      summaryFallback={currentStep.domSummaryBefore}
                    />
                    <SnapshotCard
                      label="After"
                      snapshot={currentStep.snapshotAfter}
                      summaryFallback={currentStep.domSummaryAfter}
                    />
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-lg border border-forge-border bg-forge-bg/60 p-6 text-center text-xs text-slate-400">
              No interactive action steps captured for this entry.
            </div>
          )}

          {run.logs.length > 0 && (
            <div className="mt-4 rounded-lg border border-forge-border bg-[#060910] p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                <Terminal className="h-3.5 w-3.5" />
                <span>Execution Telemetry Log</span>
              </div>
              <div className="max-h-28 space-y-0.5 overflow-y-auto font-mono text-[11px] text-slate-300">
                {run.logs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Pane (~42% / 5 cols) */}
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
                  <span>
                    {copiedSlack
                      ? 'Copied Slack Alert!'
                      : project?.slackWebhookUrl
                        ? 'Copy Slack Webhook Alert'
                        : 'Copy Slack Alert'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
