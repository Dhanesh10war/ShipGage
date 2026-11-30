import { describe, expect, it } from 'vitest';
import { DEFECT_TYPE_TO_PRD } from '../src/types';

describe('QAForge Day 1 Foundation', () => {
  it('maps defect types to PRD schema enums', () => {
    expect(DEFECT_TYPE_TO_PRD.Console).toBe('CONSOLE_ERROR');
    expect(DEFECT_TYPE_TO_PRD.Network500).toBe('NETWORK_FAILURE');
    expect(DEFECT_TYPE_TO_PRD.DeadEnd).toBe('DEAD_END_CTA');
    expect(DEFECT_TYPE_TO_PRD.VisualOverlap).toBe('VISUAL_REGRESSION');
  });
});
