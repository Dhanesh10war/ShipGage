import type { ActionStep, DetectedDefect, VerificationStatus } from '../types';
import { materializeDefect, type CandidateDefect } from './defectDetector';
import { determineReplayPolicy, type RouteFlakeInput } from './flakeMemory';

export const DEFAULT_REQUIRED_REPLAY_PASSES = 2;

export interface ReplayRunOutcome {
  reproduced: boolean;
  notes?: string;
}

export type ReplayExecutor = (
  steps: ActionStep[],
  candidate: CandidateDefect,
  attemptIndex: number
) => Promise<ReplayRunOutcome>;

export interface ReplayGateResult {
  verificationStatus: VerificationStatus;
  reproductionCount: number;
  requiredPasses: number;
  reproducedSuccessfully: boolean;
  flakeScore?: number;
  sampleSize?: number;
  defect: DetectedDefect;
}

/**
 * Replay Verification Gate (Zero False-Positive Engine):
 * Re-executes the exact action sequence in a fresh isolated context.
 * Consults `flakeMemory` when route statistics are provided: routes above the Wilson
 * lower-bound threshold automatically escalate to 3/3 isolated confirmations instead of 2/2.
 */
export async function verifyDefectWithReplayGate(params: {
  candidate: CandidateDefect;
  testRunId: string;
  defectId: string;
  projectId?: string;
  replayExecutor: ReplayExecutor;
  requiredPasses?: number;
  routeStats?: RouteFlakeInput | null;
  parallel?: boolean;
}): Promise<ReplayGateResult> {
  const policy = params.routeStats
    ? determineReplayPolicy({ routeStats: params.routeStats })
    : null;
  const requiredPasses = Math.max(
    1,
    params.requiredPasses ?? policy?.requiredPasses ?? DEFAULT_REQUIRED_REPLAY_PASSES
  );
  let successfulReplays = 0;

  const buildResult = (
    verificationStatus: VerificationStatus,
    reproductionCount: number
  ): ReplayGateResult => {
    const reproducedSuccessfully = verificationStatus === 'VERIFIED_DEFECT';
    const defect = materializeDefect(params.candidate, {
      id: params.defectId,
      testRunId: params.testRunId,
      projectId: params.projectId,
      verificationStatus,
      reproductionCount,
      reproducedSuccessfully,
      flakeScore: policy?.flakeScore,
      flakeSampleSize: policy?.sampleSize,
    });
    return {
      verificationStatus,
      reproductionCount,
      requiredPasses,
      reproducedSuccessfully,
      flakeScore: policy?.flakeScore,
      sampleSize: policy?.sampleSize,
      defect,
    };
  };

  if (params.parallel && requiredPasses > 1) {
    const outcomes = await Promise.all(
      Array.from({ length: requiredPasses }, (_, idx) =>
        params.replayExecutor(params.candidate.reproductionSteps, params.candidate, idx + 1)
      )
    );
    successfulReplays = outcomes.filter((o) => o.reproduced).length;
    if (successfulReplays < requiredPasses) {
      return buildResult('INTERMITTENT_WARNING', successfulReplays);
    }
  } else {
    for (let attempt = 1; attempt <= requiredPasses; attempt++) {
      const outcome = await params.replayExecutor(
        params.candidate.reproductionSteps,
        params.candidate,
        attempt
      );
      if (!outcome.reproduced) {
        return buildResult('INTERMITTENT_WARNING', successfulReplays);
      }
      successfulReplays += 1;
    }
  }

  return buildResult('VERIFIED_DEFECT', successfulReplays);
}
