export const MIN_FLAKE_RUNS_SAMPLE = 10;
export const DEFAULT_HIGH_FLAKE_THRESHOLD = 0.15;

export interface RouteFlakeInput {
  routeKey: string;
  runs: number;
  failures: number;
  replayFlips: number;
}

export interface AdaptiveReplayPolicy {
  requiredPasses: 2 | 3;
  flakeScore: number;
  sampleSize: number;
  insufficientData: boolean;
  reason: 'high_flake_route' | 'standard_policy' | 'insufficient_history';
}

/**
 * Computes the exact Wilson score confidence-interval lower bound for `k` events in `n` trials.
 * Used to rank genuinely flaky routes without over-indexing on small sample counts.
 */
export function wilsonLowerBound(successes: number, total: number, z = 1.96): number {
  if (total <= 0 || successes <= 0) return 0;
  const clamped = Math.min(successes, total);
  const p = clamped / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, Number(((center - margin) / denom).toFixed(4)));
}

/**
 * Selects N-of-N isolated replay confirmation passes from historical route flake rate.
 * Routes with >= 10 historical runs and Wilson lower bound >= threshold require 3/3 replays
 * instead of 2/2.
 */
export function determineReplayPolicy(params: {
  routeStats?: RouteFlakeInput | null;
  flakeThreshold?: number;
  minSampleRuns?: number;
}): AdaptiveReplayPolicy {
  const stats = params.routeStats;
  const minRuns = params.minSampleRuns ?? MIN_FLAKE_RUNS_SAMPLE;
  const threshold = params.flakeThreshold ?? DEFAULT_HIGH_FLAKE_THRESHOLD;

  if (!stats || stats.runs < minRuns) {
    const sampleSize = stats?.runs ?? 0;
    return {
      requiredPasses: 2,
      flakeScore: 0,
      sampleSize,
      insufficientData: true,
      reason: 'insufficient_history',
    };
  }

  const flakeScore = wilsonLowerBound(stats.replayFlips, stats.runs);
  if (flakeScore >= threshold) {
    return {
      requiredPasses: 3,
      flakeScore,
      sampleSize: stats.runs,
      insufficientData: false,
      reason: 'high_flake_route',
    };
  }

  return {
    requiredPasses: 2,
    flakeScore,
    sampleSize: stats.runs,
    insufficientData: false,
    reason: 'standard_policy',
  };
}
