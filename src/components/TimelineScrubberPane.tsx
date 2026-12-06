import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Film,
  Pause,
  Play,
  Terminal,
} from 'lucide-react';
import type { ActionStep, SnapshotFrame } from '../types';

interface TimelineScrubberPaneProps {
  timelineSteps: ActionStep[];
  effectiveCursor: number;
  isPlaying: boolean;
  logs: string[];
  replayVideoUrl?: string;
  onSelectStep: (idx: number) => void;
  onPrevStep: () => void;
  onNextStep: () => void;
  onTogglePlay: () => void;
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
      className="relative mt-2.5 w-full overflow-hidden rounded-md border border-forge-border bg-[#060910]"
      style={{ aspectRatio: `${vpW} / ${Math.min(vpH, Math.round(vpW * 0.72))}` }}
      aria-label={`Visual viewport preview (${vpW}x${vpH})`}
    >
      {snapshot.screenshotDataUrl ? (
        <img
          src={snapshot.screenshotDataUrl}
          alt={`Snapshot at step ${snapshot.stepIndex} (${snapshot.url})`}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-2.5 text-[10px] text-slate-500">
          <div className="flex items-center justify-between border-b border-forge-border/60 pb-1">
            <span className="truncate font-mono text-slate-400">{snapshot.title}</span>
            <span className="font-mono">
              {vpW}×{vpH}
            </span>
          </div>
          <div className="font-mono text-[10px] text-slate-500 line-clamp-3">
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
          <span className="absolute -top-4 left-0 rounded bg-rose-600 px-1 text-[9px] font-bold text-white">
            Failing Element
          </span>
        </div>
      )}

      {snapshot.secondaryBox && (
        <div
          data-testid="bounding-box-secondary"
          title={`Overlapping element (${snapshot.secondaryBox.x}, ${snapshot.secondaryBox.y})`}
          className="pointer-events-none absolute border-2 border-amber-400 bg-amber-400/20"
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

      {snapshot && <VisualViewportOverlay snapshot={snapshot} />}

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

export function TimelineScrubberPane({
  timelineSteps,
  effectiveCursor,
  isPlaying,
  logs,
  replayVideoUrl,
  onSelectStep,
  onPrevStep,
  onNextStep,
  onTogglePlay,
}: TimelineScrubberPaneProps) {
  const [viewMode, setViewMode] = useState<'split' | 'after' | 'before' | 'video'>('split');
  const currentStep = timelineSteps[effectiveCursor] ?? null;
  const availableModes = replayVideoUrl
    ? (['split', 'after', 'before', 'video'] as const)
    : (['split', 'after', 'before'] as const);

  return (
    <div className="border-b border-forge-border p-5 lg:col-span-7 lg:border-b-0 lg:border-r">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Action Step Timeline Scrubber
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="mr-1 flex items-center rounded-md border border-forge-border bg-forge-bg p-0.5 text-[11px]">
            <Eye className="mx-1.5 h-3 w-3 text-slate-400" />
            {availableModes.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`rounded px-2 py-0.5 capitalize transition ${
                  viewMode === mode
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-label="Previous step"
            disabled={effectiveCursor <= 0}
            onClick={onPrevStep}
            className="rounded-md border border-forge-border bg-forge-bg p-1.5 text-slate-300 transition hover:text-white disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
            disabled={timelineSteps.length <= 1}
            onClick={onTogglePlay}
            className="inline-flex items-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:text-white disabled:opacity-40"
          >
            {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{isPlaying ? 'Pause' : 'Replay'}</span>
          </button>
          <button
            type="button"
            aria-label="Next step"
            disabled={effectiveCursor >= timelineSteps.length - 1}
            onClick={onNextStep}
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
                onClick={() => onSelectStep(idx)}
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
                    <code className="font-mono text-violet-300">{currentStep.targetLocator}</code>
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

              {viewMode === 'video' && replayVideoUrl ? (
                <div className="rounded-lg border border-forge-border bg-[#060910] p-3">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                      <Film className="h-3.5 w-3.5 text-violet-400" />
                      Recorded Playwright WebM Replay
                    </span>
                    <a
                      href={replayVideoUrl}
                      download="qaforge-replay.webm"
                      className="inline-flex items-center gap-1 rounded border border-forge-border bg-forge-elevated px-2 py-1 text-[11px] text-slate-200 transition hover:text-white"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download .webm</span>
                    </a>
                  </div>
                  <video
                    src={replayVideoUrl}
                    controls
                    playsInline
                    className="w-full rounded border border-forge-border bg-black"
                  />
                </div>
              ) : (
                <div
                  className={`grid grid-cols-1 gap-3 ${viewMode === 'split' ? 'md:grid-cols-2' : ''}`}
                >
                  {viewMode !== 'after' && (
                    <SnapshotCard
                      label="Before"
                      snapshot={currentStep.snapshotBefore}
                      summaryFallback={currentStep.domSummaryBefore}
                    />
                  )}
                  {viewMode !== 'before' && (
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
        <div className="rounded-lg border border-forge-border bg-forge-bg/60 p-6 text-center text-xs text-slate-400">
          No interactive action steps captured for this entry.
        </div>
      )}

      {logs.length > 0 && (
        <div className="mt-4 rounded-lg border border-forge-border bg-[#060910] p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <Terminal className="h-3.5 w-3.5" />
            <span>Execution Telemetry Log</span>
          </div>
          <div className="max-h-28 space-y-0.5 overflow-y-auto font-mono text-[11px] text-slate-300">
            {logs.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
