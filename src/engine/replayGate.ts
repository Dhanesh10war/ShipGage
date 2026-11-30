import type { ActionStep, DetectedDefect, VerificationStatus } from '../types';
import { materializeDefect, type CandidateDefect } from './defectDetector';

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
  defect: DetectedDefect;
}

/**
 * Replay Verification Gate (Zero False-Positive Engine):
 * Re-executes the exact action sequence in a fresh isolated context.
 * A defect is only promoted to VERIFIED_DEFECT if it reproduces across
 * `requiredPasses` consecutive runs (default: 2). Otherwise it is logged
 * as INTERMITTENT_WARNING so engineers are never spammed with flaky alerts.
 */
export async function verifyDefectWithReplayGate(params: {
  candidate: CandidateDefect;
  testRunId: string;
  defectId: string;
  replayExecutor: ReplayExecutor;
  requiredPasses?: number;
}): Promise<ReplayGateResult> {
  const requiredPasses = Math.max(1, params.requiredPasses ?? DEFAULT_REQUIRED_REPLAY_PASSES);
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
        verificationStatus: 'INTERMITTENT_WARNING',
        reproductionCount: successfulReplays,
        reproducedSuccessfully: false,
      });

      return {
        verificationStatus: 'INTERMITTENT_WARNING',
        reproductionCount: successfulReplays,
        requiredPasses,
        reproducedSuccessfully: false,
        defect,
      };
    }

    successfulReplays += 1;
  }

  const defect = materializeDefect(params.candidate, {
    id: params.defectId,
    testRunId: params.testRunId,
    verificationStatus: 'VERIFIED_DEFECT',
    reproductionCount: successfulReplays,
    reproducedSuccessfully: true,
  });

  return {
    verificationStatus: 'VERIFIED_DEFECT',
    reproductionCount: successfulReplays,
    requiredPasses,
    reproducedSuccessfully: true,
    defect,
  };
}
