import { useEffect, useMemo, useState } from 'react';
import type { DetectedDefect, PlaywrightScript, Project, TestRun } from '../types';
import { DefectEvidencePane } from './DefectEvidencePane';
import { TimelineScrubberPane } from './TimelineScrubberPane';

interface DefectInspectorProps {
  run: TestRun | null;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  baselineScreenshotUrl?: string;
  onOpenCodeModal: (script: PlaywrightScript, defect: DetectedDefect | null) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
}

export function DefectInspector({
  run,
  project,
  playwrightBridgeAvailable = false,
  baselineScreenshotUrl,
  onOpenCodeModal,
  onOpenGitHubModal,
}: DefectInspectorProps) {
  const [selectedDefectIdx, setSelectedDefectIdx] = useState(0);
  const [stepCursor, setStepCursor] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const defects = useMemo(() => run?.defects ?? [], [run]);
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

  useEffect(() => {
    const handleShortcuts = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '[' && timelineSteps.length > 0) {
        setIsPlaying(false);
        setStepCursor(Math.max(0, effectiveCursor - 1));
      } else if (e.key === ']' && timelineSteps.length > 0) {
        setIsPlaying(false);
        setStepCursor(Math.min(timelineSteps.length - 1, effectiveCursor + 1));
      } else if ((e.key === 'j' || e.key === 'J') && defects.length > 1) {
        setSelectedDefectIdx((idx) => (idx + 1) % defects.length);
        setStepCursor(null);
      } else if ((e.key === 'k' || e.key === 'K') && defects.length > 1) {
        setSelectedDefectIdx((idx) => (idx - 1 + defects.length) % defects.length);
        setStepCursor(null);
      }
    };
    window.addEventListener('keydown', handleShortcuts);
    return () => window.removeEventListener('keydown', handleShortcuts);
  }, [defects.length, effectiveCursor, timelineSteps.length]);

  if (!run) {
    return (
      <section className="panel-surface p-8 text-center text-xs text-forge-muted">
        Select a completed or active audit above to scrub timeline frames, replay WebM clips, and
        edit synthesized Playwright tests.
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
          <h2 className="text-sm font-semibold text-forge-ink">
            Split-Screen Defect Inspector —{' '}
            <span className="font-mono text-forge-accent">{run.id}</span>
          </h2>
          <p className="tabular-metrics text-xs text-forge-muted">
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
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  idx === selectedDefectIdx
                    ? 'border-forge-accent bg-sky-500/10 text-forge-ink'
                    : 'border-forge-border bg-forge-bg text-forge-muted hover:text-forge-ink'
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
          runStatus={run.status}
          logs={run.logs}
          replayVideoUrl={run.replayVideoUrl}
          traceUrl={run.traceUrl}
          baselineScreenshotUrl={baselineScreenshotUrl}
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
            setIsPlaying((prev) => !prev);
          }}
        />

        <DefectEvidencePane
          run={run}
          activeDefect={activeDefect}
          activeScript={activeScript}
          project={project}
          playwrightBridgeAvailable={playwrightBridgeAvailable}
          onOpenCodeModal={(script) => onOpenCodeModal(script, activeDefect)}
          onOpenGitHubModal={onOpenGitHubModal}
        />
      </div>
    </section>
  );
}
