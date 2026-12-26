import { useState } from 'react';
import { toSafeMediaUrl } from '../lib/safeUrl';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Film,
  Loader2,
  Pause,
  Play,
  Terminal,
} from 'lucide-react';
import type { ActionStep, SnapshotFrame, TestRunStatus } from '../types';

interface TimelineScrubberPaneProps {
  timelineSteps: ActionStep[];
  effectiveCursor: number;
  isPlaying: boolean;
  runStatus?: TestRunStatus;
  logs: string[];
  replayVideoUrl?: string;
  traceUrl?: string;
  baselineScreenshotUrl?: string;
  onSelectStep: (idx: number) => void;
  onPrevStep: () => void;
  onNextStep: () => void;
  onTogglePlay: () => void;
}

function StepBadge({ actionType }: { actionType: ActionStep['actionType'] }) {
  const styles: Record<ActionStep['actionType'], string> = {
    goto: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    fill: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
    select: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
    click: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    wait: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
    assert: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  };
  return (
    <span
      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${styles[actionType]}`}
    >
      {actionType}
    </span>
  );
}

function toPct(val: number, total: number): string {
  if (total <= 0) return '0%';
  const clamped = Math.max(0, Math.min(100, (val / total) * 100));
  return `${clamped.toFixed(2)}%`;
}

function VisualViewportOverlay({ snapshot }: { snapshot: SnapshotFrame }) {
  const vpW = Math.max(1, snapshot.viewport.width);
  const vpH = Math.max(1, snapshot.viewport.height);
  const hasOverlay = Boolean(snapshot.highlightedBox || snapshot.secondaryBox);

  if (!snapshot.screenshotDataUrl && !hasOverlay) {
    return null;
  }

  return (
    <div
      className="relative mt-2.5 w-full overflow-hidden rounded-[4px] border border-forge-border bg-forge-bg"
      style={{ aspectRatio: `${vpW} / ${Math.min(vpH, Math.round(vpW * 0.72))}` }}
      aria-label={`Visual viewport preview (${vpW}x${vpH})`}
    >
      {toSafeMediaUrl(snapshot.screenshotDataUrl) ? (
        <img
          src={toSafeMediaUrl(snapshot.screenshotDataUrl)}
          alt={`Snapshot at step ${snapshot.stepIndex} (${snapshot.url})`}
          width={vpW}
          height={vpH}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-2.5 text-[10px] text-forge-muted">
          <div className="flex items-center justify-between border-b border-forge-border/60 pb-1">
            <span className="truncate font-mono text-forge-ink">{snapshot.title}</span>
            <span className="tabular-metrics font-mono">
              {vpW}×{vpH}
            </span>
          </div>
          <div className="line-clamp-3 font-mono text-[10px] text-forge-muted">
            {snapshot.domSummary}
          </div>
        </div>
      )}

      {snapshot.highlightedBox && (
        <div
          data-testid="bounding-box-primary"
          title={`Primary target (${snapshot.highlightedBox.x}, ${snapshot.highlightedBox.y})`}
          className="pointer-events-none absolute border-2 border-rose-500 bg-rose-500/20"
          style={{
            left: toPct(snapshot.highlightedBox.x, vpW),
            top: toPct(snapshot.highlightedBox.y, vpH),
            width: toPct(snapshot.highlightedBox.width, vpW),
            height: toPct(snapshot.highlightedBox.height, vpH),
          }}
        >
          <span className="absolute -top-4 left-0 rounded-[2px] bg-rose-700 px-1 text-[9px] font-bold text-white">
            Failing Element
          </span>
        </div>
      )}

      {snapshot.secondaryBox && (
        <div
          data-testid="bounding-box-secondary"
          title={`Overlapping element (${snapshot.secondaryBox.x}, ${snapshot.secondaryBox.y})`}
          className="pointer-events-none absolute border-2 border-amber-500 bg-amber-500/20"
          style={{
            left: toPct(snapshot.secondaryBox.x, vpW),
            top: toPct(snapshot.secondaryBox.y, vpH),
            width: toPct(snapshot.secondaryBox.width, vpW),
            height: toPct(snapshot.secondaryBox.height, vpH),
          }}
        />
      )}
    </div>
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
    <div className="panel-inset p-3">
      <div className="mb-2 flex items-center justify-between text-[11px]">
        <span className="font-semibold uppercase tracking-wider text-forge-muted">
          {label} State Snapshot
        </span>
        {snapshot && (
          <span className="tabular-metrics font-mono text-forge-muted">
            {snapshot.viewport.width}x{snapshot.viewport.height} · #{snapshot.domSignature}
          </span>
        )}
      </div>

      <p className="text-xs text-forge-ink">{snapshot?.domSummary ?? summaryFallback}</p>

      {snapshot && <VisualViewportOverlay snapshot={snapshot} />}

      {snapshot?.highlightedBox && (
        <div className="tabular-metrics mt-2 rounded-[3px] border border-rose-700/30 bg-rose-500/10 px-2.5 py-1.5 font-mono text-[11px] text-rose-800 dark:text-rose-300">
          Highlighted Box: x={snapshot.highlightedBox.x}, y={snapshot.highlightedBox.y}, w=
          {snapshot.highlightedBox.width}, h={snapshot.highlightedBox.height}
        </div>
      )}

      {snapshot && snapshot.consoleEvents.length > 0 && (
        <div className="mt-2 space-y-1">
          {snapshot.consoleEvents.slice(-2).map((evt, idx) => (
            <div
              key={idx}
              className="rounded-[3px] border border-rose-700/30 bg-rose-500/10 px-2 py-1 font-mono text-[11px] text-rose-800 dark:text-rose-300"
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
              className={`tabular-metrics rounded-[3px] border px-2 py-1 font-mono text-[11px] ${
                net.status >= 400
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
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

export function TimelineScrubberPane({
  timelineSteps,
  effectiveCursor,
  isPlaying,
  runStatus,
  logs,
  replayVideoUrl,
  traceUrl,
  baselineScreenshotUrl,
  onSelectStep,
  onPrevStep,
  onNextStep,
  onTogglePlay,
}: TimelineScrubberPaneProps) {
  const [viewMode, setViewMode] = useState<
    'split' | 'after' | 'before' | 'diff' | 'heatmap' | 'video'
  >('split');
  const [diffPct, setDiffPct] = useState(50);
  const currentStep = timelineSteps[effectiveCursor] ?? null;

  const compareBeforeUrl = toSafeMediaUrl(
    baselineScreenshotUrl ||
      currentStep?.snapshotBefore?.baselineScreenshotUrl ||
      currentStep?.snapshotBefore?.screenshotDataUrl
  );
  const compareAfterUrl = toSafeMediaUrl(
    currentStep?.snapshotAfter?.screenshotDataUrl || currentStep?.snapshotBefore?.screenshotDataUrl
  );
  const safeReplayVideoUrl = toSafeMediaUrl(replayVideoUrl);
  const hasVisualDiff = Boolean(compareBeforeUrl && compareAfterUrl);
  const hasHeatmap = Boolean(currentStep?.snapshotAfter?.heatmapDataUrl || hasVisualDiff);

  const availableModes = [
    'split',
    'after',
    'before',
    ...(hasVisualDiff ? (['diff'] as const) : []),
    ...(hasHeatmap ? (['heatmap'] as const) : []),
    ...(safeReplayVideoUrl ? (['video'] as const) : []),
  ] as const;

  const effectiveViewMode = (availableModes as readonly string[]).includes(viewMode)
    ? viewMode
    : 'split';

  return (
    <div className="border-b border-forge-border p-4 sm:p-5 lg:col-span-7 lg:border-b-0 lg:border-r">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-forge-muted">
            Action Step Timeline Scrubber
          </h3>
          {timelineSteps.length > 0 && (
            <span className="tabular-metrics rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-mono text-[10px] text-forge-muted">
              {effectiveCursor + 1}/{timelineSteps.length}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="mr-1 flex items-center rounded-[4px] border border-forge-border bg-forge-bg p-0.5 text-[11px]">
            <Eye className="mx-1.5 h-3 w-3 text-forge-muted" />
            {availableModes.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`btn-press rounded-[3px] px-2 py-0.5 capitalize ${
                  effectiveViewMode === mode
                    ? 'bg-forge-accent text-white'
                    : 'text-forge-muted hover:text-forge-ink'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {toSafeMediaUrl(traceUrl) && (
            <a
              href={toSafeMediaUrl(traceUrl)}
              download="shipgage-trace.zip"
              rel="noopener noreferrer"
              className="btn-press inline-flex h-7 items-center gap-1 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-[11px] font-medium text-forge-ink hover:border-forge-accent"
              title="Download Playwright trace.zip for trace.playwright.dev inspection"
            >
              <Download className="h-3 w-3" />
              <span>Trace .zip</span>
            </a>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous step"
              disabled={effectiveCursor <= 0}
              onClick={onPrevStep}
              className="btn-press rounded-[4px] border border-forge-border bg-forge-bg p-1.5 text-forge-ink hover:border-forge-accent disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
              disabled={timelineSteps.length <= 1}
              onClick={onTogglePlay}
              className="btn-press inline-flex h-7 items-center gap-1 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink hover:border-forge-accent disabled:opacity-40"
            >
              {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>{isPlaying ? 'Pause' : 'Replay'}</span>
            </button>
            <button
              type="button"
              aria-label="Next step"
              disabled={effectiveCursor >= timelineSteps.length - 1}
              onClick={onNextStep}
              className="btn-press rounded-[4px] border border-forge-border bg-forge-bg p-1.5 text-forge-ink hover:border-forge-accent disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {runStatus === 'RUNNING' && (
        <div
          role="status"
          aria-live="polite"
          className="mb-3 flex items-center gap-2 rounded-[4px] border border-sky-700/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-800 dark:text-sky-300"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Live audit running: capturing route steps and 2x replay proof...</span>
        </div>
      )}

      {timelineSteps.length > 0 ? (
        <>
          <div className="mb-3.5 flex gap-1.5 overflow-x-auto pb-1">
            {timelineSteps.map((st, idx) => (
              <button
                key={`${st.stepIndex}-${idx}`}
                type="button"
                onClick={() => onSelectStep(idx)}
                className={`btn-press flex shrink-0 items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 text-xs ${
                  idx === effectiveCursor
                    ? 'border-forge-accent bg-forge-accent/10 text-forge-ink'
                    : 'border-forge-border bg-forge-bg text-forge-muted hover:text-forge-ink'
                }`}
              >
                <span className="tabular-metrics font-mono text-[11px] text-forge-muted">
                  {st.stepIndex}.
                </span>
                <StepBadge actionType={st.actionType} />
                <span className="max-w-[130px] truncate">{st.targetLabel}</span>
                <span className="tabular-metrics font-mono text-[10px] text-forge-muted">
                  {st.durationMs}ms
                </span>
              </button>
            ))}
          </div>

          {currentStep && (
            <div className="space-y-3">
              <div className="panel-inset px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StepBadge actionType={currentStep.actionType} />
                    <code className="font-mono text-forge-accent">{currentStep.targetLocator}</code>
                  </div>
                  <span className="tabular-metrics font-mono text-[11px] text-forge-muted">
                    {currentStep.durationMs}ms · {currentStep.urlAfter}
                  </span>
                </div>
                {currentStep.inputValue && (
                  <p className="mt-1.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                    Synthetic Input: &quot;{currentStep.inputValue}&quot;
                  </p>
                )}
              </div>

              {effectiveViewMode === 'video' && safeReplayVideoUrl ? (
                <div className="code-surface rounded-[4px] border border-forge-border p-3">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                      <Film className="h-3.5 w-3.5 text-sky-400" />
                      Recorded Playwright WebM Replay
                    </span>
                    <a
                      href={safeReplayVideoUrl}
                      download="shipgage-replay.webm"
                      rel="noopener noreferrer"
                      className="btn-press inline-flex items-center gap-1 rounded-[3px] border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:text-white"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download .webm</span>
                    </a>
                  </div>
                  <video
                    src={safeReplayVideoUrl}
                    controls
                    playsInline
                    className="w-full rounded-[3px] border border-slate-800 bg-black"
                  />
                </div>
              ) : effectiveViewMode === 'diff' && compareBeforeUrl && compareAfterUrl ? (
                <div className="panel-inset p-3">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-forge-muted">
                    <span>
                      {baselineScreenshotUrl ? 'Pinned Passing Baseline' : 'Before Step Snapshot'}
                    </span>
                    <span className="tabular-metrics font-mono font-semibold text-forge-ink">
                      Split {diffPct}%
                    </span>
                    <span>Current Step After</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={diffPct}
                    onChange={(e) => setDiffPct(Number(e.target.value))}
                    aria-label="Visual comparison slider"
                    className="mb-2.5 w-full accent-forge-accent"
                  />
                  <div className="relative overflow-hidden rounded-[3px] border border-forge-border bg-black">
                    <img
                      src={compareAfterUrl}
                      alt="Current step after screenshot"
                      width={1366}
                      height={900}
                      loading="lazy"
                      decoding="async"
                      className="block w-full object-cover object-top"
                    />
                    <div
                      className="pointer-events-none absolute inset-0 overflow-hidden"
                      style={{ clipPath: `inset(0 ${100 - diffPct}% 0 0)` }}
                    >
                      <img
                        src={compareBeforeUrl}
                        alt="Baseline or before screenshot"
                        width={1366}
                        height={900}
                        loading="lazy"
                        decoding="async"
                        className="block h-full w-full object-cover object-top"
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-stone-200"
                      style={{ left: `${diffPct}%` }}
                    />
                  </div>
                </div>
              ) : effectiveViewMode === 'heatmap' && hasHeatmap ? (
                <div className="panel-inset p-3">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-forge-muted">
                    <span>Pixelmatch Visual Regression Heatmap</span>
                    <span className="tabular-metrics rounded-[3px] bg-rose-500/15 px-1.5 py-0.5 font-mono font-semibold text-rose-800 dark:text-rose-300">
                      {currentStep.snapshotAfter?.pixelMismatchPct !== undefined
                        ? `${currentStep.snapshotAfter.pixelMismatchPct}% pixel delta`
                        : 'Baseline Comparison'}
                    </span>
                  </div>
                  <div className="relative overflow-hidden rounded-[3px] border border-forge-border bg-black">
                    <img
                      src={
                        currentStep.snapshotAfter?.heatmapDataUrl ||
                        compareAfterUrl ||
                        compareBeforeUrl
                      }
                      alt="Pixel regression heatmap"
                      width={1366}
                      height={900}
                      loading="lazy"
                      decoding="async"
                      className="block w-full object-cover object-top"
                    />
                  </div>
                </div>
              ) : (
                <div
                  className={`grid grid-cols-1 gap-3 ${effectiveViewMode === 'split' ? 'md:grid-cols-2' : ''}`}
                >
                  {effectiveViewMode !== 'after' && (
                    <SnapshotCard
                      label="Before"
                      snapshot={currentStep.snapshotBefore}
                      summaryFallback={currentStep.domSummaryBefore}
                    />
                  )}
                  {effectiveViewMode !== 'before' && (
                    <SnapshotCard
                      label="After"
                      snapshot={currentStep.snapshotAfter}
                      summaryFallback={currentStep.domSummaryAfter}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="panel-inset p-6 text-center text-xs text-forge-muted">
          {runStatus === 'RUNNING'
            ? 'Streaming step telemetry from browser runner...'
            : 'No interactive action steps captured for this entry.'}
        </div>
      )}

      {logs.length > 0 && (
        <div className="code-surface mt-4 rounded-[4px] border border-forge-border p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <Terminal className="h-3.5 w-3.5" />
            <span>Execution Telemetry Stream</span>
          </div>
          <div className="max-h-32 space-y-0.5 overflow-y-auto font-mono text-[11px] text-slate-300">
            {logs.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
