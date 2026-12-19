import { buildUnifiedDiffForLines } from '../patchDiff';
import { findTargetLinesForFile, type PatchTemplate } from './types';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const undefinedPropertyAccessTemplate: PatchTemplate = {
  id: 'undefinedPropertyAccess',
  apply(input) {
    if (
      input.defect.type !== 'Console' &&
      !/undefined|null|Cannot read properties|is not an object/i.test(input.defect.errorMessage)
    ) {
      return null;
    }

    const propMatch =
      input.defect.errorMessage.match(/reading ['"]([A-Za-z_$][A-Za-z0-9_$]*)['"]/i) ||
      input.defect.errorMessage.match(/of (?:undefined|null)[^.]*\.([A-Za-z_$][A-Za-z0-9_$]*)/i);
    const targetProp = propMatch?.[1];

    const propPattern = targetProp
      ? new RegExp(`([A-Za-z_$)\\]])\\.(${escapeRegex(targetProp)})\\b(?!\\s*=(?!=))`)
      : /([A-Za-z_$)\]])\.([A-Za-z_$][A-Za-z0-9_$]*)\b(?!\s*=(?!=))/;

    const hit = findTargetLinesForFile(input, (line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('import ')) return false;
      return propPattern.test(line);
    });
    if (!hit) return null;

    const line = hit.lines[hit.lineIndex0];
    const updated = line.replace(propPattern, '$1?.$2');
    if (updated === line) return null;

    const diff = buildUnifiedDiffForLines(
      hit.file,
      input.sourceFiles[hit.file],
      hit.lineIndex0,
      1,
      [updated]
    );
    return {
      templateId: 'undefinedPropertyAccess',
      file: hit.file,
      diff,
      rationale: `Guarded dereference with optional chaining (?.) on "${targetProp || 'property'}"`,
    };
  },
};
