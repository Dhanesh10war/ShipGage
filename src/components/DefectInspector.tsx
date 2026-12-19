import { useEffect, useMemo, useState } from 'react';
import { Check, Download, FileJson, Loader2 } from 'lucide-react';
import { formatRunAsJunitXml } from '../engine/junitFormatter';
import type {
  DefectDisposition,
  DetectedDefect,
  FixProposal,
  PlaywrightScript,
  Project,
  TestRun,
} from '../types';
import { DefectEvidencePane } from './DefectEvidencePane';
import { TimelineScrubberPane } from './TimelineScrubberPane';

interface DefectInspectorProps {
  run: TestRun | null;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  baselineScreenshotUrl?: string;
  onOpenCodeModal: (script: PlaywrightScript, defect: DetectedDefect | null) => void;
  onOpenGitHubModal: (defect: DetectedDefect, script?: PlaywrightScript) => void;
  onApproveBaseline?: (defect: DetectedDefect) => Promise<void> | void;
  onRejectBaseline?: (defect: DetectedDefect) => Promise<void> | void;
  onOpenFixPr?: (defect: DetectedDefect, proposal: FixProposal) => Promise<void> | void;
  onDispositionDefect?: (
    defect: DetectedDefect,
    disposition: DefectDisposition
  ) => Promise<void> | void;
  onNotify?: (title: string, detail?: string) => void;
}

const AUDIT_PIPELINE_PHASES = [
  { id: 'crawl', label: '1. Graph Crawl' },
  { id: 'sweep', label: '2. 390px & Desktop Sweep' },
  { id: 'replay', label: '3. 2/2 Replay Proof' },
  { id: 'synth', label: '4. .spec.ts Synthesis' },
] as const;

function resolvePipelinePhaseIndex(logs: string[]): number {
  const joined = logs.join(' ').toLowerCase();
  if (joined.includes('synthesiz') || joined.includes('.spec.ts') || joined.includes('completed')) {
    return 3;
  }
  if (joined.includes('replay') || joined.includes('verif')) return 2;
  if (joined.includes('390') || joined.includes('sweep') || joined.includes('viewport')) return 1;
  return 0;
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function DefectInspector({
  run,
  project,
  playwrightBridgeAvailable = false,
  baselineScreenshotUrl,
  onOpenCodeModal,
  onOpenGitHubModal,
  onApproveBaseline,
  onRejectBaseline,
  onOpenFixPr,
  onDispositionDefect,
  onNotify,
}: DefectInspectorProps) {
  const [selectedDefectIdx, setSelectedDefectIdx] = useState(0);
  const [defectFilter, setDefectFilter] = useState<'ALL' | 'VERIFIED' | 'FLAKY'>('ALL');
  const [stepCursor, setStepCursor] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const allDefects = useMemo(() => run?.defects ?? [], [run]);
  const hasMixedStatuses = useMemo(
    () =>
      allDefects.some((d) => d.verificationStatus === 'VERIFIED_DEFECT') &&
      allDefects.some((d) => d.verificationStatus !== 'VERIFIED_DEFECT'),
    [allDefects]
  );

  const defects = useMemo(() => {
    if (defectFilter === 'VERIFIED') {
      return allDefects.filter((d) => d.verificationStatus === 'VERIFIED_DEFECT');
    }
    if (defectFilter === 'FLAKY') {
      return allDefects.filter((d) => d.verificationStatus !== 'VERIFIED_DEFECT');
    }
    return allDefects;
  }, [allDefects, defectFilter]);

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
      <section className="panel-surface p-10 text-center">
        <p className="text-sm font-medium text-forge-ink">Defect Workbench Ready</p>
        <p className="mt-1 text-xs text-forge-muted">
          Select any completed or active audit above to scrub timeline frames, inspect root-cause
          forensics, replay WebM clips, and export synthesized Playwright tests.
        </p>
      </section>
    );
  }

  const activeScript = activeDefect
    ? run.scripts.find((s) => s.defectId === activeDefect.id || s.id === activeDefect.scriptId)
    : undefined;
  const activePhaseIdx = run.status === 'RUNNING' ? resolvePipelinePhaseIndex(run.logs) : 3;

  return (
    <section aria-label="Split-Screen Defect Inspector" className="panel-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-4 py-3.5 sm:px-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-forge-ink">
              Split-Screen Defect Inspector:{' '}
              <span className="font-mono text-forge-accent">{run.id}</span>
            </h2>
            {defects.length > 1 && (
              <span className="hidden rounded border border-forge-border bg-forge-bg px-1.5 py-0.5 font-mono text-[10px] text-forge-muted sm:inline-block">
                Keys: J/K defects · [/] steps
              </span>
            )}
          </div>
          <p className="tabular-metrics mt-0.5 text-xs text-forge-muted">
            {run.projectName} · {run.pagesCrawledCount} state(s) mapped · {run.actionsExecutedCount}{' '}
            step(s) executed
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {run.status !== 'RUNNING' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const xml = formatRunAsJunitXml(run);
                  triggerFileDownload(`${run.id}-junit.xml`, xml, 'application/xml');
                  onNotify?.('Exported JUnit XML', `${run.id}-junit.xml`);
                }}
                className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] border border-forge-border bg-forge-elevated px-2 text-[11px] font-medium text-forge-ink hover:border-forge-accent"
              >
                <Download className="h-3 w-3" />
                <span>JUnit XML</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const json = JSON.stringify(run, null, 2);
                  triggerFileDownload(`${run.id}-report.json`, json, 'application/json');
                  onNotify?.('Exported Run JSON', `${run.id}-report.json`);
                }}
                className="btn-press inline-flex h-7 items-center gap-1 rounded-[3px] border border-forge-border bg-forge-elevated px-2 text-[11px] font-medium text-forge-ink hover:border-forge-accent"
              >
                <FileJson className="h-3 w-3" />
                <span>Run JSON</span>
              </button>
            </div>
          )}

          {hasMixedStatuses && (
            <div
              role="group"
              aria-label="Filter findings by verification"
              className="flex rounded-[3px] border border-forge-border bg-forge-bg p-0.5 text-[11px]"
            >
              {(['ALL', 'VERIFIED', 'FLAKY'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setDefectFilter(mode);
                    setSelectedDefectIdx(0);
                    setStepCursor(null);
                  }}
                  className={`btn-press rounded-[2px] px-2 py-0.5 capitalize ${
                    defectFilter === mode
                      ? 'bg-forge-accent text-white'
                      : 'text-forge-muted hover:text-forge-ink'
                  }`}
                >
                  {mode.toLowerCase()}
                </button>
              ))}
            </div>
          )}

          {defects.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Detected defects">
              {defects.map((def, idx) => {
                const isSelected = idx === selectedDefectIdx;
                const isVerified = def.verificationStatus === 'VERIFIED_DEFECT';
                return (
                  <button
                    key={def.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => {
                      setSelectedDefectIdx(idx);
                      setStepCursor(null);
                      setIsPlaying(false);
                    }}
                    className={`btn-press inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1 text-xs font-medium ${
                      isSelected
                        ? 'border-forge-accent bg-forge-accent/10 text-forge-ink'
                        : 'border-forge-border bg-forge-bg text-forge-muted hover:text-forge-ink'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-[1px] ${
                        isVerified ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                    />
                    <span>
                      {def.type} ({isVerified ? 'Verified' : 'Flaky'})
                    </span>
                    {def.rootCause && (
                      <span className="tabular-metrics font-mono text-[10px] opacity-75">
                        {def.rootCause.confidenceScore}%
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {run.status === 'RUNNING' && (
        <div
          aria-label="Live audit execution stages"
          className="grid grid-cols-2 gap-2 border-b border-forge-border bg-forge-bg px-4 py-2.5 sm:grid-cols-4 sm:px-5"
        >
          {AUDIT_PIPELINE_PHASES.map((phase, idx) => {
            const done = idx < activePhaseIdx;
            const current = idx === activePhaseIdx;
            return (
              <div
                key={phase.id}
                className={`flex items-center gap-2 rounded-[4px] border px-2.5 py-1.5 text-[11px] font-medium ${
                  current
                    ? 'border-sky-700/45 bg-sky-500/10 text-sky-800 dark:text-sky-300'
                    : done
                      ? 'border-emerald-700/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                      : 'border-forge-border bg-forge-surface text-forge-muted'
                }`}
              >
                {done ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : current ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-600 dark:text-sky-400" />
                ) : (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-[1px] bg-forge-muted/40" />
                )}
                <span className="truncate">{phase.label}</span>
              </div>
            );
          })}
        </div>
      )}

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
          onApproveBaseline={onApproveBaseline}
          onRejectBaseline={onRejectBaseline}
          onOpenFixPr={onOpenFixPr}
          onDispositionDefect={onDispositionDefect}
          onNotify={onNotify}
        />
      </div>
    </section>
  );
}
