import { useEffect, useMemo, useState } from 'react';
import type { DetectedDefect, PlaywrightScript, Project, TestRun } from '../types';
import { DefectEvidencePane } from './DefectEvidencePane';
import { TimelineScrubberPane } from './TimelineScrubberPane';

interface DefectInspectorProps {
  run: TestRun | null;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  onOpenCodeModal: (script: PlaywrightScript) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
}

export function DefectInspector({
  run,
  project,
  playwrightBridgeAvailable = false,
  onOpenCodeModal,
  onOpenGitHubModal,
}: DefectInspectorProps) {
  const [selectedDefectIdx, setSelectedDefectIdx] = useState(0);
  const [stepCursor, setStepCursor] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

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

  const activeScript = activeDefect
    ? run.scripts.find((s) => s.defectId === activeDefect.id || s.id === activeDefect.scriptId)
    : undefined;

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

      <div className="grid grid-cols-1 lg:grid-cols-12">
        <TimelineScrubberPane
          timelineSteps={timelineSteps}
          effectiveCursor={effectiveCursor}
          isPlaying={isPlaying}
          logs={run.logs}
          replayVideoUrl={run.replayVideoUrl}
          onSelectStep={(idx) => {
            setIsPlaying(false);
            setStepCursor(idx);
          }}
          onPrevStep={() => setStepCursor(Math.max(0, effectiveCursor - 1))}
          onNextStep={() => setStepCursor(Math.min(timelineSteps.length - 1, effectiveCursor + 1))}
          onTogglePlay={() => {
            if (!isPlaying && effectiveCursor >= timelineSteps.length - 1) {
              setStepCursor(0);
            }
            setIsPlaying((p) => !p);
          }}
        />

        <DefectEvidencePane
          run={run}
          activeDefect={activeDefect}
          activeScript={activeScript}
          project={project}
          playwrightBridgeAvailable={playwrightBridgeAvailable}
          onOpenCodeModal={onOpenCodeModal}
          onOpenGitHubModal={onOpenGitHubModal}
        />
      </div>
    </section>
  );
}
