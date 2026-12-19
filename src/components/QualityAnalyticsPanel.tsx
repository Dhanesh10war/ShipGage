import { useEffect, useState } from 'react';
import { HelpCircle, RefreshCw } from 'lucide-react';
import type { AnalyticsWindowDays, QualityAnalyticsSummary } from '../types';
import { BarList, PercentileStrip, Sparkline } from './charts/SvgCharts';

interface QualityAnalyticsPanelProps {
  projectId: string | null;
  workerBaseUrl?: string;
  /** Optional externally fetched / fixture summary (for tests or controlled embedding) */
  summaryOverride?: QualityAnalyticsSummary | null;
  loadingOverride?: boolean;
  errorOverride?: string | null;
}

const METRIC_DEFINITIONS = {
  escapeRate:
    'Verified defect signatures whose first_seen_env = production divided by all verified signatures first seen in the selected window (requires >= 10 signatures).',
  mttr: 'Median of (resolved_at - first_seen_at) for signatures absent on the same route for 2 consecutive replay-confirmed runs (requires >= 5 resolved signatures).',
  flakyRoutes:
    'Top 10 routes ranked by Wilson score lower bound of replay flips / runs (minimum 10 runs).',
  latency:
    'Per-endpoint p50/p95/p99 merged from endpoint_latency_daily log-bucket histograms; values are approximate to +/-1 log bucket.',
} as const;

function formatDurationMs(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round((ms / 3_600_000) * 10) / 10;
  if (hrs < 48) return `${hrs}h`;
  return `${Math.round((hrs / 24) * 10) / 10}d`;
}

function MetricDefinitionTip({ label, definition }: { label: string; definition: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        title={definition}
        aria-label={`${label} definition`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded p-0.5 text-forge-muted hover:text-forge-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="tooltip"
          className="absolute right-0 top-6 z-20 w-64 rounded-[4px] border border-forge-border bg-forge-surface p-2.5 text-[11px] font-normal leading-relaxed text-forge-ink"
        >
          {definition}
        </div>
      )}
    </div>
  );
}

export function QualityAnalyticsPanel({
  projectId,
  workerBaseUrl,
  summaryOverride,
  loadingOverride,
  errorOverride,
}: QualityAnalyticsPanelProps) {
  const [windowDays, setWindowDays] = useState<AnalyticsWindowDays>(30);
  const [fetched, setFetched] = useState<{
    key: string;
    summary: QualityAnalyticsSummary | null;
    error: string | null;
  } | null>(null);

  const fetchKey = projectId ? `${projectId}:${workerBaseUrl || ''}:${windowDays}` : '';

  useEffect(() => {
    if (summaryOverride !== undefined || !projectId) {
      return;
    }
    const controller = new AbortController();
    const base = workerBaseUrl?.trim().replace(/\/+$/, '') || '';
    const endpoint = base
      ? `${base}/api/analytics/quality?projectId=${encodeURIComponent(projectId)}&window=${windowDays}d`
      : `/api/analytics/quality?projectId=${encodeURIComponent(projectId)}&window=${windowDays}d`;

    fetch(endpoint, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errPayload.error || `Analytics returned HTTP ${res.status}`);
        }
        return (await res.json()) as QualityAnalyticsSummary;
      })
      .then((data) => {
        setFetched({ key: fetchKey, summary: data, error: null });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setFetched({
          key: fetchKey,
          summary: null,
          error: err instanceof Error ? err.message : 'Unable to load quality analytics.',
        });
      });

    return () => controller.abort();
  }, [projectId, workerBaseUrl, windowDays, summaryOverride, fetchKey]);

  const effectiveLoading =
    loadingOverride ??
    (summaryOverride === undefined && Boolean(fetchKey) && fetched?.key !== fetchKey);
  const effectiveError = errorOverride ?? (fetched?.key === fetchKey ? fetched.error : null);
  const activeSummary =
    summaryOverride !== undefined
      ? summaryOverride
      : fetched?.key === fetchKey
        ? fetched.summary
        : null;

  return (
    <section aria-label="Quality Analytics" className="space-y-4">
      <div className="panel-surface flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-forge-ink">Longitudinal Quality Metrics</h2>
          <p className="text-xs text-forge-muted">
            Computed exclusively from persisted Postgres runs, signatures, and log-bucket rollups.
          </p>
        </div>
        <div role="group" aria-label="Analytics time window" className="flex items-center gap-1.5">
          {([7, 30, 90] as AnalyticsWindowDays[]).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWindowDays(w)}
              aria-pressed={windowDays === w}
              className={`tabular-metrics btn-press h-8 rounded-[4px] border px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent ${
                windowDays === w
                  ? 'border-forge-accent bg-forge-accent/15 text-forge-ink'
                  : 'border-forge-border bg-forge-bg text-forge-muted hover:text-forge-ink'
              }`}
            >
              {w}d
            </button>
          ))}
        </div>
      </div>

      {effectiveLoading && (
        <div
          role="status"
          className="panel-surface flex items-center gap-2 px-4 py-6 text-xs text-forge-muted"
        >
          <RefreshCw className="h-4 w-4 animate-spin text-forge-accent" />
          <span>Querying persisted analytics rollups...</span>
        </div>
      )}

      {!effectiveLoading && effectiveError && (
        <div
          role="alert"
          className="rounded-[4px] border border-rose-700/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          {effectiveError}
        </div>
      )}

      {!effectiveLoading && !effectiveError && !activeSummary && (
        <div className="panel-surface px-4 py-6 text-center text-xs text-forge-muted">
          Select a project and run persisted audits to inspect longitudinal quality analytics.
        </div>
      )}

      {!effectiveLoading && !effectiveError && activeSummary && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {/* Escape Rate */}
            <div className="panel-surface space-y-2 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
                  Regression Escape Rate
                </span>
                <MetricDefinitionTip
                  label="Regression Escape Rate"
                  definition={METRIC_DEFINITIONS.escapeRate}
                />
              </div>
              {activeSummary.escapeRate.sufficient && activeSummary.escapeRate.valuePct !== null ? (
                <div>
                  <p className="tabular-metrics text-2xl font-bold text-forge-ink">
                    {activeSummary.escapeRate.valuePct}%
                  </p>
                  <p className="tabular-metrics mt-1 text-xs text-forge-muted">
                    {activeSummary.escapeRate.escapedCount} production-first of{' '}
                    {activeSummary.escapeRate.sampleSize} verified signatures
                  </p>
                </div>
              ) : (
                <p className="tabular-metrics rounded-[3px] border border-dashed border-forge-border bg-forge-bg px-3 py-2 text-xs text-forge-muted">
                  Not enough data yet (n = {activeSummary.escapeRate.sampleSize} of{' '}
                  {activeSummary.escapeRate.minRequired} signatures)
                </p>
              )}
            </div>

            {/* Median MTTR */}
            <div className="panel-surface space-y-2 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
                  Median MTTR
                </span>
                <MetricDefinitionTip label="Median MTTR" definition={METRIC_DEFINITIONS.mttr} />
              </div>
              {activeSummary.mttr.sufficient && activeSummary.mttr.medianMs !== null ? (
                <div>
                  <p className="tabular-metrics text-2xl font-bold text-forge-ink">
                    {formatDurationMs(activeSummary.mttr.medianMs)}
                  </p>
                  <p className="tabular-metrics mt-1 text-xs text-forge-muted">
                    Across {activeSummary.mttr.sampleSize} replay-confirmed resolved signatures
                  </p>
                </div>
              ) : (
                <p className="tabular-metrics rounded-[3px] border border-dashed border-forge-border bg-forge-bg px-3 py-2 text-xs text-forge-muted">
                  Not enough data yet (n = {activeSummary.mttr.sampleSize} of{' '}
                  {activeSummary.mttr.minRequired} resolved)
                </p>
              )}
            </div>

            {/* Signature Trend Sparkline */}
            <div className="panel-surface space-y-2 p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
                  Verified Signatures ({activeSummary.windowDays}d)
                </span>
              </div>
              <Sparkline
                title={`Verified defect signatures over ${activeSummary.windowDays}d`}
                points={activeSummary.dailySignatureCounts.map((d) => ({
                  label: d.day,
                  value: d.count,
                }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Flakiest Routes */}
            <div className="panel-surface space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-forge-muted">
                  Flakiest Routes (Wilson Lower Bound)
                </h3>
                <MetricDefinitionTip
                  label="Flakiest Routes"
                  definition={METRIC_DEFINITIONS.flakyRoutes}
                />
              </div>
              <BarList
                title="Top 10 flakiest routes"
                emptyLabel="Not enough route telemetry persisted yet."
                items={activeSummary.flakiestRoutes.map((r) => ({
                  id: r.routeKey,
                  label: r.routeKey,
                  value: r.wilsonLowerBound,
                  maxValue: 1,
                  meta: `score ${r.wilsonLowerBound.toFixed(3)} · ${r.replayFlips}/${r.runs} runs`,
                }))}
              />
            </div>

            {/* Endpoint Latency p50/p95/p99 */}
            <div className="panel-surface space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-forge-muted">
                    Endpoint Latency (p50 / p95 / p99)
                  </h3>
                  <p className="text-[11px] text-forge-muted">
                    Approximate to &plusmn;1 log bucket
                  </p>
                </div>
                <MetricDefinitionTip
                  label="Endpoint Latency"
                  definition={METRIC_DEFINITIONS.latency}
                />
              </div>
              {activeSummary.endpointLatencies.length === 0 ? (
                <div className="rounded-[4px] border border-dashed border-forge-border px-3 py-4 text-center text-xs text-forge-muted">
                  No persisted HTTP latency histograms in this window.
                </div>
              ) : (
                <div className="space-y-2">
                  {activeSummary.endpointLatencies.map((ep) => (
                    <PercentileStrip
                      key={`${ep.method}:${ep.endpointTemplate}`}
                      label={`${ep.method} ${ep.endpointTemplate}`}
                      p50Ms={ep.p50Ms}
                      p95Ms={ep.p95Ms}
                      p99Ms={ep.p99Ms}
                      sampleCount={ep.sampleCount}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
