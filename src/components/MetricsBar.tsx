import { AlertOctagon, ArrowUpRight, CheckCircle2, FileCode2, ShieldCheck } from 'lucide-react';
import type { TestRun } from '../types';

interface MetricsBarProps {
  runs: TestRun[];
  verifiedSpecCount?: number;
  onJumpToNextBlocker?: () => void;
}

export function MetricsBar({ runs, verifiedSpecCount = 0, onJumpToNextBlocker }: MetricsBarProps) {
  const totalRuns = runs.length;
  const passedRuns = runs.filter((r) => r.status === 'PASSED').length;
  const failedRuns = runs.filter((r) => r.status === 'FAILED');
  const openVerifiedBlockers = runs.reduce((acc, run) => acc + run.defectsCount, 0);
  const flakesBlocked = runs.reduce((acc, run) => acc + run.intermittentWarningsCount, 0);
  const totalScriptsReady = runs.reduce((acc, run) => acc + run.scripts.length, 0);

  const cards = [
    {
      label: 'Open Verified Blockers',
      value: String(openVerifiedBlockers),
      subtext:
        openVerifiedBlockers > 0
          ? `${failedRuns.length} failed run(s) need inspection — click to jump`
          : 'Zero confirmed regressions in current queue',
      icon: AlertOctagon,
      accent:
        openVerifiedBlockers > 0
          ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25'
          : 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
      onClick: openVerifiedBlockers > 0 ? onJumpToNextBlocker : undefined,
    },
    {
      label: 'Flakes Quarantined',
      value: String(flakesBlocked),
      subtext:
        flakesBlocked > 0
          ? 'Blocked by 2/2 Replay Gate (no false alerts)'
          : '100% signal discipline enforced',
      icon: ShieldCheck,
      accent: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25',
    },
    {
      label: 'Executed Audits',
      value: String(totalRuns),
      subtext:
        totalRuns > 0
          ? `${passedRuns} healthy · ${failedRuns.length} with verified bugs`
          : 'Launch a staging URL or demo scenario below',
      icon: CheckCircle2,
      accent: 'text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/25',
    },
    {
      label: 'Regression Specs Ready',
      value: String(totalScriptsReady),
      subtext:
        verifiedSpecCount > 0
          ? `${verifiedSpecCount} verified live via @playwright/test`
          : 'Standalone editable .spec.ts outputs',
      icon: FileCode2,
      accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
    },
  ];

  return (
    <section
      aria-label="Triage Summary"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      {cards.map((card) => {
        const Icon = card.icon;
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
            className={`panel-surface flex items-start justify-between gap-3 px-4 py-3.5 text-left ${
              interactive
                ? 'btn-press cursor-pointer hover:border-forge-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent'
                : ''
            }`}
          >
            <div className="min-w-0">
              <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
                <span>{card.label}</span>
                {interactive && <ArrowUpRight className="h-3 w-3 text-rose-500" />}
              </p>
              <p className="tabular-metrics mt-1 text-2xl font-bold tracking-tight text-forge-ink">
                {card.value}
              </p>
              <p className="mt-1 truncate text-[11px] text-forge-muted" title={card.subtext}>
                {card.subtext}
              </p>
            </div>
            <div className={`shrink-0 rounded-lg border p-2 ${card.accent}`}>
              <Icon className="h-4 w-4" />
            </div>
          </div>
        );
      })}
    </section>
  );
}
