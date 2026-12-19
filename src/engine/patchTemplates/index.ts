import { buttonDefaultSubmitTemplate } from './buttonDefaultSubmit';
import { flexOverflowTemplate } from './flexOverflow';
import { missingAccessibleNameTemplate } from './missingAccessibleName';
import { missingAltTextTemplate } from './missingAltText';
import type { PatchTemplate, PatchTemplateInput, PatchTemplateMatch } from './types';
import { undefinedPropertyAccessTemplate } from './undefinedPropertyAccess';
import { unhandledRejectionTemplate } from './unhandledRejection';

export const PATCH_TEMPLATES: readonly PatchTemplate[] = [
  missingAltTextTemplate,
  missingAccessibleNameTemplate,
  buttonDefaultSubmitTemplate,
  undefinedPropertyAccessTemplate,
  unhandledRejectionTemplate,
  flexOverflowTemplate,
];

export type { PatchTemplate, PatchTemplateInput, PatchTemplateMatch } from './types';

/**
 * Evaluates deterministic AST/line repair templates in priority order and returns the first
 * clean minimal fix match.
 */
export function synthesizeTemplatePatch(input: PatchTemplateInput): PatchTemplateMatch | null {
  for (const template of PATCH_TEMPLATES) {
    const match = template.apply(input);
    if (match) return match;
  }
  return null;
}
