import { ArrowUpRight } from 'lucide-react';
import type { TestRun } from '../types';

interface MetricsBarProps {
  runs: TestRun[];
  verifiedSpecCount?: number;
  onJumpToNextBlocker?: () => void;
}

export function MetricsBar({ runs, verifiedSpecCount = 0, onJumpToNextBlocker }: MetricsBarProps) {
  const totalRuns = runs.length;
  const passedRuns = runs.filter((r) => r.status === 'PASSED').length;
  const incompleteRuns = runs.filter((r) => r.status === 'COVERAGE_INCOMPLETE').length;
  const failedRuns = runs.filter((r) => r.status === 'FAILED');
  const openVerifiedBlockers = runs.reduce((acc, run) => acc + run.defectsCount, 0);
  const flakesBlocked = runs.reduce((acc, run) => acc + run.intermittentWarningsCount, 0);
  const totalScriptsReady = runs.reduce((acc, run) => acc + run.scripts.length, 0);

  const cards = [
    {
      index: '01 · BLOCKERS',
      label: 'Open Verified Blockers',
      value: String(openVerifiedBlockers),
      subtext:
        openVerifiedBlockers > 0
          ? `${failedRuns.length} failed run(s) need inspection: click to jump`
          : 'Zero confirmed regressions in current queue',
      tagTone:
        openVerifiedBlockers > 0
          ? 'text-rose-800 dark:text-rose-300'
          : 'text-emerald-800 dark:text-emerald-300',
      onClick: openVerifiedBlockers > 0 ? onJumpToNextBlocker : undefined,
    },
    {
      index: '02 · QUARANTINE',
      label: 'Flakes Quarantined',
      value: String(flakesBlocked),
      subtext:
        flakesBlocked > 0
          ? 'Blocked by 2/2 Replay Gate (no false alerts)'
          : '0 unverified alerts in queue',
      tagTone: 'text-amber-800 dark:text-amber-300',
    },
    {
      index: '03 · AUDITS',
      label: 'Executed Audits',
      value: String(totalRuns),
      subtext:
        totalRuns > 0
          ? `${passedRuns} healthy · ${failedRuns.length} failed${
              incompleteRuns > 0 ? ` · ${incompleteRuns} incomplete` : ''
            }`
          : 'Launch a staging URL or demo scenario below',
      tagTone: 'text-forge-accent',
    },
    {
      index: '04 · SPECS',
      label: 'Regression Specs Ready',
      value: String(totalScriptsReady),
      subtext:
        verifiedSpecCount > 0
          ? `${verifiedSpecCount} verified live via @playwright/test`
          : 'Standalone editable .spec.ts outputs',
      tagTone: 'text-emerald-800 dark:text-emerald-300',
    },
  ];

  return (
    <section
      aria-label="Triage Summary"
      className="grid grid-cols-1 divide-y divide-forge-border border border-forge-border bg-forge-surface sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0"
    >
      {cards.map((card) => {
        const interactive = Boolean(card.onClick);
        return (
          <div
            key={card.label}
            role={interactive ? 'button' : undefined}
            tabIndex={interactive ? 0 : undefined}
            onClick={card.onClick}
            onKeyDown={(e) => {
              if (interactive && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                card.onClick?.();
              }
            }}
            className={`px-4 py-3.5 text-left ${
              interactive
                ? 'btn-press cursor-pointer hover:bg-forge-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`font-mono text-[10px] font-semibold tracking-wider ${card.tagTone}`}
              >
                {card.index}
              </span>
              {interactive && (
                <ArrowUpRight className="h-3.5 w-3.5 text-rose-700 dark:text-rose-300" />
              )}
            </div>
            <p className="mt-1 text-[11px] font-medium text-forge-muted">{card.label}</p>
            <p className="tabular-metrics mt-1 text-3xl font-bold leading-none tracking-tight text-forge-ink">
              {card.value}
            </p>
            <p className="mt-2 truncate text-[11px] text-forge-muted" title={card.subtext}>
              {card.subtext}
            </p>
          </div>
        );
      })}
    </section>
  );
}
