import { Bug, Clock, Layers, ShieldAlert } from 'lucide-react';
import type { TestRun } from '../types';

interface MetricsBarProps {
  runs: TestRun[];
}

export function MetricsBar({ runs }: MetricsBarProps) {
  const totalRuns = runs.length;
  const totalVerifiedDefects = runs.reduce((acc, run) => acc + run.defectsCount, 0);
  const totalFlakyBlocked = runs.reduce((acc, run) => acc + run.intermittentWarningsCount, 0);
  // Estimate 18 minutes of manual QA regression testing saved per autonomous run + 4 min per action batch
  const totalActions = runs.reduce((acc, run) => acc + run.actionsExecutedCount, 0);
  const hoursSaved = ((totalRuns * 18 + totalActions * 2) / 60).toFixed(1);

  const cards = [
    {
      label: 'Total Runs',
      value: String(totalRuns),
      subtext: `${runs.filter((r) => r.status === 'PASSED').length} passed · ${runs.filter((r) => r.status === 'FAILED').length} failed`,
      icon: Layers,
      accent: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
    },
    {
      label: 'Total Defects Caught',
      value: String(totalVerifiedDefects),
      subtext: '100% replay-verified (2/2 passes)',
      icon: Bug,
      accent: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
    },
    {
      label: 'Flaky False Alarms Blocked',
      value: String(totalFlakyBlocked),
      subtext: 'Quarantined by Replay Gate',
      icon: ShieldAlert,
      accent: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    },
    {
      label: 'Hours of Manual QA Saved',
      value: `${hoursSaved}h`,
      subtext: `${totalActions} autonomous UI steps executed`,
      icon: Clock,
      accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    },
  ];

  return (
    <section
      aria-label="Summary Metrics"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div key={card.label} className="panel-surface flex items-start justify-between p-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                {card.label}
              </p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-white">{card.value}</p>
              <p className="mt-1 text-xs text-slate-400">{card.subtext}</p>
            </div>
            <div className={`rounded-lg border p-2.5 ${card.accent}`}>
              <Icon className="h-4 w-4" />
            </div>
          </div>
        );
      })}
    </section>
  );
}
