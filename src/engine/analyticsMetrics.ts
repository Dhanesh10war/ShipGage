import type {
  AnalyticsWindowDays,
  EndpointLatencyPercentiles,
  FlakiestRouteEntry,
  QualityAnalyticsSummary,
} from '../types';
import { normalizeRouteKey } from './defectSignature';
import { wilsonLowerBound } from './flakeMemory';

/**
 * Fixed 16 logarithmically-spaced upper bounds (ms) for `endpoint_latency_daily.buckets`.
 * The final bucket (`Infinity`) absorbs samples > 15,000 ms.
 */
export const LATENCY_BUCKET_UPPER_BOUNDS_MS: readonly number[] = [
  10,
  20,
  40,
  80,
  120,
  200,
  350,
  500,
  750,
  1000,
  1500,
  2500,
  4000,
  7500,
  15000,
  Infinity,
];

export const ESCAPE_RATE_MIN_SIGNATURES = 10;
export const MTTR_MIN_RESOLVED = 5;

export interface PersistedDefectSignatureRecord {
  signature: string;
  projectId: string;
  vector: string;
  routeKey: string;
  firstSeenAt: string;
  firstSeenEnv: 'pr' | 'preview' | 'production' | string;
  lastSeenAt: string;
  resolvedAt?: string | null;
  verified?: boolean;
}

export interface PersistedRouteStatRecord {
  routeKey: string;
  runs: number;
  failures: number;
  replayFlips: number;
}

export interface PersistedEndpointLatencyRecord {
  endpointTemplate: string;
  method: string;
  buckets: number[];
  count: number;
}

export function createEmptyLatencyBuckets(): number[] {
  return new Array<number>(LATENCY_BUCKET_UPPER_BOUNDS_MS.length).fill(0);
}

/**
 * Increments the appropriate log-scale latency bucket for a network sample in milliseconds.
 */
export function recordLatencySample(buckets: number[], durationMs: number): number[] {
  const out =
    buckets.length === LATENCY_BUCKET_UPPER_BOUNDS_MS.length
      ? [...buckets]
      : createEmptyLatencyBuckets();
  const safeMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
  for (let i = 0; i < LATENCY_BUCKET_UPPER_BOUNDS_MS.length; i += 1) {
    if (safeMs <= LATENCY_BUCKET_UPPER_BOUNDS_MS[i]) {
      out[i] += 1;
      return out;
    }
  }
  out[out.length - 1] += 1;
  return out;
}

/**
 * Merges daily histogram bucket vectors across multiple days via element-wise summation.
 */
export function mergeLatencyBuckets(rows: number[][]): number[] {
  const merged = createEmptyLatencyBuckets();
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    for (let i = 0; i < merged.length && i < row.length; i += 1) {
      merged[i] += Number(row[i] || 0);
    }
  }
  return merged;
}

/**
 * Estimates p50/p95/p99 latency from merged log-bucket histogram counts.
 * Results are accurate to +/- 1 log bucket.
 */
export function estimateHistogramPercentile(buckets: number[], percentile: number): number {
  const total = buckets.reduce((sum, n) => sum + Math.max(0, Number(n || 0)), 0);
  if (total <= 0) return 0;

  const clampedP = Math.max(0, Math.min(100, percentile));
  const targetRank = Math.max(1, Math.ceil((clampedP / 100) * total));
  let cumulative = 0;

  for (let i = 0; i < LATENCY_BUCKET_UPPER_BOUNDS_MS.length; i += 1) {
    const bucketCount = Math.max(0, Number(buckets[i] || 0));
    if (bucketCount === 0) continue;
    const prevCumulative = cumulative;
    cumulative += bucketCount;
    if (cumulative >= targetRank) {
      const lower = i === 0 ? 0 : LATENCY_BUCKET_UPPER_BOUNDS_MS[i - 1];
      const rawUpper = LATENCY_BUCKET_UPPER_BOUNDS_MS[i];
      const upper = Number.isFinite(rawUpper) ? rawUpper : 20000;
      const fraction = (targetRank - prevCumulative) / bucketCount;
      return Math.round(lower + (upper - lower) * fraction);
    }
  }

  return 0;
}

/**
 * Normalizes a URL/pathname into a stable endpoint template (`/api/orders/123` -> `/api/orders/:id`).
 */
export function normalizeEndpointTemplate(rawUrlOrPath: string): string {
  return normalizeRouteKey(rawUrlOrPath);
}

/**
 * Exact Regression Escape Rate:
 * verified defect signatures whose `first_seen_env = 'production'` / all verified signatures first seen in window.
 */
export function computeRegressionEscapeRate(
  signatures: PersistedDefectSignatureRecord[],
  windowDays: AnalyticsWindowDays,
  now = new Date()
): QualityAnalyticsSummary['escapeRate'] {
  const cutoffMs = now.getTime() - windowDays * 86_400_000;
  const inWindow = signatures.filter((sig) => {
    if (sig.verified === false) return false;
    const ts = new Date(sig.firstSeenAt).getTime();
    return Number.isFinite(ts) && ts >= cutoffMs && ts <= now.getTime();
  });

  const sampleSize = inWindow.length;
  const escapedCount = inWindow.filter((s) => s.firstSeenEnv === 'production').length;

  if (sampleSize < ESCAPE_RATE_MIN_SIGNATURES) {
    return {
      sufficient: false,
      sampleSize,
      minRequired: ESCAPE_RATE_MIN_SIGNATURES,
      escapedCount,
      valuePct: null,
      message: `Not enough data yet (n = ${sampleSize} of ${ESCAPE_RATE_MIN_SIGNATURES} signatures)`,
    };
  }

  return {
    sufficient: true,
    sampleSize,
    minRequired: ESCAPE_RATE_MIN_SIGNATURES,
    escapedCount,
    valuePct: Math.round((escapedCount / sampleSize) * 1000) / 10,
  };
}

/**
 * Exact MTTR:
 * median of (`resolved_at - first_seen_at`) for signatures resolved inside the window.
 */
export function computeMedianMttrMs(
  signatures: PersistedDefectSignatureRecord[],
  windowDays: AnalyticsWindowDays,
  now = new Date()
): QualityAnalyticsSummary['mttr'] {
  const cutoffMs = now.getTime() - windowDays * 86_400_000;
  const durations = signatures
    .filter((sig) => {
      if (!sig.resolvedAt) return false;
      const resolvedMs = new Date(sig.resolvedAt).getTime();
      return Number.isFinite(resolvedMs) && resolvedMs >= cutoffMs && resolvedMs <= now.getTime();
    })
    .map((sig) => {
      const start = new Date(sig.firstSeenAt).getTime();
      const end = new Date(sig.resolvedAt as string).getTime();
      return Math.max(0, end - start);
    })
    .sort((a, b) => a - b);

  const sampleSize = durations.length;
  if (sampleSize < MTTR_MIN_RESOLVED) {
    return {
      sufficient: false,
      sampleSize,
      minRequired: MTTR_MIN_RESOLVED,
      medianMs: null,
      message: `Not enough data yet (n = ${sampleSize} of ${MTTR_MIN_RESOLVED} resolved signatures)`,
    };
  }

  const mid = Math.floor(sampleSize / 2);
  const medianMs =
    sampleSize % 2 === 1 ? durations[mid] : Math.round((durations[mid - 1] + durations[mid]) / 2);

  return {
    sufficient: true,
    sampleSize,
    minRequired: MTTR_MIN_RESOLVED,
    medianMs,
  };
}

/**
 * Ranks top routes by Wilson lower bound (min 10 runs threshold via Wave 2 `wilsonLowerBound`).
 */
export function rankFlakiestRoutes(
  rows: PersistedRouteStatRecord[],
  limit = 10
): FlakiestRouteEntry[] {
  const aggregated = new Map<string, { runs: number; failures: number; replayFlips: number }>();
  for (const row of rows) {
    const key = normalizeRouteKey(row.routeKey);
    const cur = aggregated.get(key) || { runs: 0, failures: 0, replayFlips: 0 };
    cur.runs += Math.max(0, Number(row.runs || 0));
    cur.failures += Math.max(0, Number(row.failures || 0));
    cur.replayFlips += Math.max(0, Number(row.replayFlips || 0));
    aggregated.set(key, cur);
  }

  return Array.from(aggregated.entries())
    .map(([routeKey, stats]) => ({
      routeKey,
      runs: stats.runs,
      failures: stats.failures,
      replayFlips: stats.replayFlips,
      wilsonLowerBound:
        stats.runs >= 10
          ? Math.round(wilsonLowerBound(stats.replayFlips, stats.runs) * 1000) / 1000
          : 0,
    }))
    .filter((entry) => entry.runs > 0)
    .sort((a, b) => {
      if (b.wilsonLowerBound !== a.wilsonLowerBound) {
        return b.wilsonLowerBound - a.wilsonLowerBound;
      }
      return b.runs - a.runs;
    })
    .slice(0, limit);
}

/**
 * Merges daily endpoint histogram rows into per-(method, endpoint_template) p50/p95/p99 summaries.
 */
export function summarizeEndpointLatencies(
  rows: PersistedEndpointLatencyRecord[],
  limit = 12
): EndpointLatencyPercentiles[] {
  const grouped = new Map<
    string,
    { method: string; endpointTemplate: string; bucketRows: number[][]; count: number }
  >();

  for (const row of rows) {
    const method = String(row.method || 'GET').toUpperCase();
    const endpointTemplate = normalizeEndpointTemplate(row.endpointTemplate);
    const key = `${method} ${endpointTemplate}`;
    const cur = grouped.get(key) || {
      method,
      endpointTemplate,
      bucketRows: [],
      count: 0,
    };
    cur.bucketRows.push(row.buckets);
    cur.count += Math.max(0, Number(row.count || 0));
    grouped.set(key, cur);
  }

  return Array.from(grouped.values())
    .map((entry) => {
      const merged = mergeLatencyBuckets(entry.bucketRows);
      const count = entry.count || merged.reduce((s, n) => s + n, 0);
      return {
        method: entry.method,
        endpointTemplate: entry.endpointTemplate,
        sampleCount: count,
        p50Ms: estimateHistogramPercentile(merged, 50),
        p95Ms: estimateHistogramPercentile(merged, 95),
        p99Ms: estimateHistogramPercentile(merged, 99),
        approximate: true as const,
        bucketNote: 'Approximate to +/-1 log bucket',
      };
    })
    .filter((item) => item.sampleCount > 0)
    .sort((a, b) => b.p95Ms - a.p95Ms)
    .slice(0, limit);
}

/**
 * Builds deterministic daily signature counts over `[now - (windowDays - 1), now]`.
 */
export function buildDailySignatureTrend(
  signatures: PersistedDefectSignatureRecord[],
  windowDays: AnalyticsWindowDays,
  now = new Date()
): Array<{ day: string; count: number }> {
  const dayBuckets = new Map<string, number>();
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const d = new Date(now.getTime() - offset * 86_400_000);
    dayBuckets.set(d.toISOString().slice(0, 10), 0);
  }
  for (const sig of signatures) {
    if (sig.verified === false) continue;
    const dayKey = new Date(sig.firstSeenAt).toISOString().slice(0, 10);
    if (dayBuckets.has(dayKey)) {
      dayBuckets.set(dayKey, (dayBuckets.get(dayKey) || 0) + 1);
    }
  }
  return Array.from(dayBuckets.entries()).map(([day, count]) => ({ day, count }));
}

export function buildQualityAnalyticsSummary(params: {
  windowDays: AnalyticsWindowDays;
  signatures: PersistedDefectSignatureRecord[];
  routeStats: PersistedRouteStatRecord[];
  latencyRows: PersistedEndpointLatencyRecord[];
  now?: Date;
}): QualityAnalyticsSummary {
  const now = params.now ?? new Date();
  return {
    windowDays: params.windowDays,
    escapeRate: computeRegressionEscapeRate(params.signatures, params.windowDays, now),
    mttr: computeMedianMttrMs(params.signatures, params.windowDays, now),
    flakiestRoutes: rankFlakiestRoutes(params.routeStats, 10),
    endpointLatencies: summarizeEndpointLatencies(params.latencyRows, 12),
    dailySignatureCounts: buildDailySignatureTrend(params.signatures, params.windowDays, now),
  };
}
