import { buildUnifiedDiffForLines } from '../patchDiff';
import { findTargetLinesForFile, type PatchTemplate } from './types';

function isInsideForm(lines: string[], idx0: number): boolean {
  for (let i = idx0; i >= Math.max(0, idx0 - 25); i -= 1) {
    if (/<\/form>/i.test(lines[i]) && i < idx0) return false;
    if (/<form\b/i.test(lines[i])) return true;
  }
  return false;
}

export const buttonDefaultSubmitTemplate: PatchTemplate = {
  id: 'buttonDefaultSubmit',
  apply(input) {
    if (
      input.defect.type !== 'DeadEnd' &&
      input.defect.type !== 'Network500' &&
      !/submit|button.*type|<form|reload/i.test(
        `${input.defect.errorMessage} ${input.defect.rootCause?.suggestedFix || ''}`
      )
    ) {
      return null;
    }

    const hit = findTargetLinesForFile(input, (line, idx0, allLines) => {
      if (!/<button\b/i.test(line)) return false;
      if (/\btype\s*=/i.test(line)) return false;
      // Only target non-submit helper buttons inside <form> (or with explicit onClick)
      if (!isInsideForm(allLines, idx0) && !/\bonClick\s*=/i.test(line)) return false;
      return !/submit|save|checkout|pay/i.test(line);
    });
    if (!hit) return null;

    const line = hit.lines[hit.lineIndex0];
    const updated = line.replace(/(<button\b)/i, '$1 type="button"');
    if (updated === line) return null;

    const diff = buildUnifiedDiffForLines(
      hit.file,
      input.sourceFiles[hit.file],
      hit.lineIndex0,
      1,
      [updated]
    );
    return {
      templateId: 'buttonDefaultSubmit',
      file: hit.file,
      diff,
      rationale: 'Added explicit type="button" to prevent unintended form submission reload',
    };
  },
};
