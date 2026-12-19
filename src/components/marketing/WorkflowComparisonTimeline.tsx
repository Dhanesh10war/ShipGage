import { useState } from 'react';
import { BRAND } from '../../config/brand';

const WORKFLOW_STAGES = [
  {
    step: '01 · Discovery',
    manual: 'Brittle selectors break on async hydration, portals, or open shadow roots.',
    qaforge:
      'Parallel BFS and flow runner pierce open shadow DOM, OOPIFs, and GraphQL HTTP 200 error bodies.',
  },
  {
    step: '02 · Verification',
    manual: 'CI marks the PR red from a single transient network blip or slow font render.',
    qaforge:
      'Replay Gate runs the minimal failing sequence across two fresh isolated contexts before failing.',
  },
  {
    step: '03 · Forensics',
    manual: 'Engineer hunts through generic CI text logs with no visual box or original line.',
    qaforge:
      'Captures WebM video, pixel heatmap, trace.zip, and source-map resolved TypeScript stack frames.',
  },
  {
    step: '04 · Ship & Guard',
    manual: 'Team writes a brittle regression test by hand or skips the check completely.',
    qaforge:
      'Exports ARIA-first @playwright/test specs plus sandbox-verified <= 40 line fix diffs.',
  },
] as const;

/**
 * Scrubbable & keyboard-steppable comparison timeline: Brittle Manual Scripts vs Parallel QAForge Runs.
 */
export function WorkflowComparisonTimeline() {
  const [activeStageIdx, setActiveStageIdx] = useState(1);
  const current = WORKFLOW_STAGES[activeStageIdx];

  return (
    <div className="border-y border-forge-border">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-forge-border py-4">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
            Workflow Comparison
          </p>
          <h3 className="mt-1 font-display text-xl font-semibold tracking-tight text-forge-ink sm:text-2xl">
            Brittle Manual Scripts vs. Parallel {BRAND.name} Runs
          </h3>
        </div>
        <div role="tablist" aria-label="Pipeline stage selector" className="flex flex-wrap gap-5">
          {WORKFLOW_STAGES.map((stage, idx) => (
            <button
              key={stage.step}
              type="button"
              role="tab"
              aria-selected={activeStageIdx === idx}
              onClick={() => setActiveStageIdx(idx)}
              className={`tabular-metrics -mb-[17px] border-b-2 pb-3 font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                activeStageIdx === idx
                  ? 'border-forge-accent text-forge-ink'
                  : 'border-transparent text-forge-muted hover:text-forge-ink'
              }`}
            >
              {stage.step}
            </button>
          ))}
        </div>
      </div>

      <div className="border-b border-forge-border py-3">
        <div className="flex items-center justify-between gap-4 text-[11px] text-forge-muted">
          <label htmlFor="workflow-stage-scrubber" className="font-mono uppercase tracking-wider">
            Scrub Pipeline Stage · <span className="text-forge-ink">{current.step}</span>
          </label>
          <input
            id="workflow-stage-scrubber"
            type="range"
            min={0}
            max={WORKFLOW_STAGES.length - 1}
            step={1}
            value={activeStageIdx}
            onChange={(e) => setActiveStageIdx(Number(e.target.value))}
            aria-label="Workflow stage comparison scrubber"
            className="h-1.5 w-48 cursor-pointer accent-forge-accent sm:w-64"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-forge-border md:grid-cols-2 md:divide-x md:divide-y-0">
        <div className="py-6 md:pr-8">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
            Brittle Manual Scripts
          </p>
          <p className="mt-2.5 text-sm leading-relaxed text-forge-muted">{current.manual}</p>
        </div>
        <div className="py-6 md:pl-8">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
            Parallel {BRAND.name} Runs ({current.step})
          </p>
          <p className="mt-2.5 text-sm leading-relaxed text-forge-ink">{current.qaforge}</p>
        </div>
      </div>
    </div>
  );
}
