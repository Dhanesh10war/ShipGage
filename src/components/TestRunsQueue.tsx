import { useState } from 'react';
import { Clock3, ExternalLink, Loader2, Search, Trash2, XCircle } from 'lucide-react';
import type { TestRun, TestRunStatus } from '../types';

interface TestRunsQueueProps {
  runs: TestRun[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  onDeleteRun?: (runId: string) => void;
  statusFilterOverride?: 'ALL' | TestRunStatus;
  onStatusFilterChange?: (next: 'ALL' | TestRunStatus) => void;
}

function formatRelativeAge(isoDate: string): string {
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return '';
  const deltaSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (deltaSec < 45) return 'just now';
  if (deltaSec < 3600) return `${Math.floor(deltaSec / 60)}m ago`;
  if (deltaSec < 86400) return `${Math.floor(deltaSec / 3600)}h ago`;
  return `${Math.floor(deltaSec / 86400)}d ago`;
}

function StatusBadge({ status }: { status: TestRunStatus }) {
  if (status === 'PASSED') {
    return (
      <span className="badge-passed">
        <span className="h-1.5 w-1.5 bg-forge-passed" />
        Passed
      </span>
    );
  }
  if (status === 'FAILED') {
    return (
      <span className="badge-failed">
        <XCircle className="h-3.5 w-3.5" />
        Failed
      </span>
    );
  }
  if (status === 'RUNNING') {
    return (
      <span className="badge-running">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Running
      </span>
    );
  }
  if (status === 'COVERAGE_INCOMPLETE') {
    return (
      <span className="badge-warning">
        <Clock3 className="h-3.5 w-3.5" />
        Incomplete
      </span>
    );
  }
  return (
    <span className="badge-warning">
      <Clock3 className="h-3.5 w-3.5" />
      Timed Out
    </span>
  );
}

export function TestRunsQueue({
  runs,
  selectedRunId,
  onSelectRun,
  onDeleteRun,
  statusFilterOverride,
  onStatusFilterChange,
}: TestRunsQueueProps) {
  const [internalStatusFilter, setInternalStatusFilter] = useState<'ALL' | TestRunStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const statusFilter = statusFilterOverride ?? internalStatusFilter;
  const setStatusFilter = (next: 'ALL' | TestRunStatus) => {
    setInternalStatusFilter(next);
    onStatusFilterChange?.(next);
  };

  const filteredRuns = runs.filter((run) => {
    const matchesStatus = statusFilter === 'ALL' || run.status === statusFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      !q ||
      run.projectName.toLowerCase().includes(q) ||
      run.targetUrl.toLowerCase().includes(q) ||
      run.id.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  return (
    <section className="panel-surface overflow-hidden" aria-label="Test Runs Overview">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-sm font-semibold text-forge-ink">Test Runs Overview</h2>
          <span className="tabular-metrics rounded-none border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[10px] text-forge-muted">
            {filteredRuns.length}/{runs.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-forge-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter runs or URL..."
              aria-label="Filter test runs"
              className="h-8 w-44 rounded-none border border-forge-border bg-forge-bg pl-8 pr-2.5 text-xs text-forge-ink placeholder:text-forge-muted outline-none transition-colors focus:border-forge-accent sm:w-52"
            />
          </div>

          <div
            role="group"
            aria-label="Filter runs by status"
            className="flex flex-wrap rounded-none border border-forge-border bg-forge-bg p-0.5 text-xs"
          >
            {(['ALL', 'PASSED', 'FAILED', 'COVERAGE_INCOMPLETE', 'RUNNING'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`btn-press inline-flex h-8 items-center rounded-none px-2.5 text-[11px] font-medium ${
                  statusFilter === tab
                    ? 'bg-forge-accent text-white'
                    : 'text-forge-muted hover:text-forge-ink'
                }`}
              >
                {tab === 'ALL'
                  ? 'All'
                  : tab === 'COVERAGE_INCOMPLETE'
                    ? 'Incomplete'
                    : tab.charAt(0) + tab.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile card list */}
      <div className="divide-y divide-forge-border md:hidden">
        {filteredRuns.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-forge-muted">
            {runs.length === 0
              ? 'No audit runs yet. Launch a live URL or sandbox target above.'
              : 'No test runs match your current filter.'}
          </div>
        ) : (
          filteredRuns.map((run) => {
            const isSelected = run.id === selectedRunId;
            return (
              <div
                key={run.id}
                className={`flex items-start justify-between gap-2 px-4 py-3 transition-colors ${
                  isSelected ? 'bg-forge-accent/10' : 'hover:bg-forge-elevated/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectRun(run.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-xs text-forge-ink">{run.id}</span>
                    <StatusBadge status={run.status} />
                  </div>
                  <p className="mt-1 text-sm font-medium text-forge-ink">{run.projectName}</p>
                  <p className="truncate font-mono text-[11px] text-forge-muted">{run.targetUrl}</p>
                  <div className="mt-2 flex items-center justify-between text-xs">
                    <span
                      className={`tabular-metrics font-mono font-semibold ${
                        run.defectsCount > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {run.defectsCount} defect(s)
                    </span>
                    <span className="tabular-metrics font-mono text-forge-muted">
                      {(run.durationMs / 1000).toFixed(2)}s · {formatRelativeAge(run.startedAt)}
                    </span>
                  </div>
                </button>
                {onDeleteRun && run.status !== 'RUNNING' && (
                  <button
                    type="button"
                    aria-label={`Remove run ${run.id}`}
                    onClick={() => onDeleteRun(run.id)}
                    className="btn-press rounded-none p-1.5 text-forge-muted hover:bg-rose-500/10 hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Desktop accessible table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-forge-border bg-forge-bg/70 text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
            <tr>
              <th className="px-5 py-2.5">Run ID</th>
              <th className="px-4 py-2.5">Target Application</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Verified Defects</th>
              <th className="px-4 py-2.5">Duration</th>
              <th className="px-4 py-2.5">Trigger</th>
              {onDeleteRun && <th className="px-4 py-2.5 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-forge-border/60">
            {filteredRuns.length === 0 ? (
              <tr>
                <td
                  colSpan={onDeleteRun ? 7 : 6}
                  className="px-5 py-8 text-center text-forge-muted"
                >
                  {runs.length === 0
                    ? 'No audit runs yet. Launch a live URL or sandbox target above to verify flows.'
                    : 'No test runs match the current filter.'}
                </td>
              </tr>
            ) : (
              filteredRuns.map((run) => {
                const isSelected = run.id === selectedRunId;
                return (
                  <tr
                    key={run.id}
                    tabIndex={0}
                    aria-selected={isSelected}
                    onClick={() => onSelectRun(run.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectRun(run.id);
                      }
                    }}
                    className={`cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-forge-accent ${
                      isSelected ? 'bg-forge-accent/10' : 'hover:bg-forge-elevated/55'
                    }`}
                  >
                    <td className="px-5 py-2.5 font-mono text-[11px] text-forge-ink">
                      <div>{run.id}</div>
                      <div className="text-[10px] text-forge-muted">
                        {formatRelativeAge(run.startedAt)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-forge-ink">{run.projectName}</div>
                      <div className="flex items-center gap-1 text-[11px] text-forge-muted">
                        <span className="max-w-[280px] truncate font-mono">{run.targetUrl}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={run.status} />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`tabular-metrics font-mono font-semibold ${
                            run.defectsCount > 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {run.defectsCount}
                        </span>
                        {run.intermittentWarningsCount > 0 && (
                          <span className="badge-warning text-[10px]">
                            {run.intermittentWarningsCount} flaky blocked
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="tabular-metrics px-4 py-2.5 font-mono text-forge-muted">
                      {(run.durationMs / 1000).toFixed(2)}s
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-none border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[10px] text-forge-muted">
                        {run.triggerType}
                      </span>
                    </td>
                    {onDeleteRun && (
                      <td className="px-4 py-2.5 text-right">
                        {run.status !== 'RUNNING' && (
                          <button
                            type="button"
                            aria-label={`Remove run ${run.id}`}
                            title="Remove run from history"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteRun(run.id);
                            }}
                            className="btn-press rounded-none p-1.5 text-forge-muted hover:bg-rose-500/10 hover:text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
