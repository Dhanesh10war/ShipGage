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
}): Promise<ReplayGateResult> {
  const policy = params.routeStats
    ? determineReplayPolicy({ routeStats: params.routeStats })
    : null;
  const requiredPasses = Math.max(
    1,
    params.requiredPasses ?? policy?.requiredPasses ?? DEFAULT_REQUIRED_REPLAY_PASSES
  );
  let successfulReplays = 0;

  for (let attempt = 1; attempt <= requiredPasses; attempt++) {
    const outcome = await params.replayExecutor(
      params.candidate.reproductionSteps,
      params.candidate,
      attempt
    );

    if (!outcome.reproduced) {
      const defect = materializeDefect(params.candidate, {
        id: params.defectId,
        testRunId: params.testRunId,
        projectId: params.projectId,
        verificationStatus: 'INTERMITTENT_WARNING',
        reproductionCount: successfulReplays,
        reproducedSuccessfully: false,
        flakeScore: policy?.flakeScore,
        flakeSampleSize: policy?.sampleSize,
      });

      return {
        verificationStatus: 'INTERMITTENT_WARNING',
        reproductionCount: successfulReplays,
        requiredPasses,
        reproducedSuccessfully: false,
        flakeScore: policy?.flakeScore,
        sampleSize: policy?.sampleSize,
        defect,
      };
    }

    successfulReplays += 1;
  }

  const defect = materializeDefect(params.candidate, {
    id: params.defectId,
    testRunId: params.testRunId,
    projectId: params.projectId,
    verificationStatus: 'VERIFIED_DEFECT',
    reproductionCount: successfulReplays,
    reproducedSuccessfully: true,
    flakeScore: policy?.flakeScore,
    flakeSampleSize: policy?.sampleSize,
  });

  return {
    verificationStatus: 'VERIFIED_DEFECT',
    reproductionCount: successfulReplays,
    requiredPasses,
    reproducedSuccessfully: true,
    flakeScore: policy?.flakeScore,
    sampleSize: policy?.sampleSize,
    defect,
  };
}
