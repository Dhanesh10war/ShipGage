import { useState } from 'react';
import { CheckCircle2, Clock3, ExternalLink, Loader2, Search, XCircle } from 'lucide-react';
import type { TestRun, TestRunStatus } from '../types';

interface TestRunsQueueProps {
  runs: TestRun[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
}

function StatusBadge({ status }: { status: TestRunStatus }) {
  if (status === 'PASSED') {
    return (
      <span className="badge-passed">
        <CheckCircle2 className="h-3.5 w-3.5" />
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
  return (
    <span className="badge-warning">
      <Clock3 className="h-3.5 w-3.5" />
      Timed Out
    </span>
  );
}

export function TestRunsQueue({ runs, selectedRunId, onSelectRun }: TestRunsQueueProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | TestRunStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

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
    <section className="panel-surface overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-white">Test Runs Overview</h2>
          <p className="text-xs text-slate-400">
            Select any audit run to inspect timeline snapshots and export Playwright scripts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter runs or URL..."
              aria-label="Filter test runs"
              className="h-8 w-48 rounded-lg border border-forge-border bg-forge-bg pl-8 pr-2.5 text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-violet-500"
            />
          </div>

          <div className="flex rounded-lg border border-forge-border bg-forge-bg p-0.5 text-xs">
            {(['ALL', 'PASSED', 'FAILED', 'RUNNING'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  statusFilter === tab
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab === 'ALL' ? 'All' : tab.charAt(0) + tab.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-forge-border bg-forge-bg/60 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-5 py-2.5 font-medium">Run ID</th>
              <th className="px-4 py-2.5 font-medium">Target Application</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Defects</th>
              <th className="px-4 py-2.5 font-medium">Duration</th>
              <th className="px-5 py-2.5 font-medium">Trigger</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-forge-border/60">
            {filteredRuns.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                  No test runs match the current filter. Click <strong>Run Audit</strong> to start an autonomous crawl.
                </td>
              </tr>
            ) : (
              filteredRuns.map((run) => {
                const isSelected = run.id === selectedRunId;
                return (
                  <tr
                    key={run.id}
                    onClick={() => onSelectRun(run.id)}
                    className={`cursor-pointer transition ${
                      isSelected
                        ? 'bg-violet-500/10'
                        : 'hover:bg-forge-elevated/60'
                    }`}
                  >
                    <td className="px-5 py-3 font-mono text-slate-300">{run.id}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{run.projectName}</div>
                      <div className="flex items-center gap-1 text-[11px] text-slate-400">
                        <span className="truncate max-w-[260px]">{run.targetUrl}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={run.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono font-semibold ${
                            run.defectsCount > 0 ? 'text-rose-400' : 'text-emerald-400'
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
                    <td className="px-4 py-3 font-mono text-slate-300">
                      {(run.durationMs / 1000).toFixed(2)}s
                    </td>
                    <td className="px-5 py-3">
                      <span className="rounded border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[10px] text-slate-300">
                        {run.triggerType}
                      </span>
                    </td>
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
