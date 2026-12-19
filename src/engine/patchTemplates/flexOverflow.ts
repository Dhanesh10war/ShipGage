import { buildUnifiedDiffForLines } from '../patchDiff';
import { findTargetLinesForFile, type PatchTemplate } from './types';

function hasFlexParentNearby(lines: string[], idx0: number): boolean {
  for (let i = idx0; i >= Math.max(0, idx0 - 6); i -= 1) {
    if (/\bflex\b|display:\s*flex/i.test(lines[i])) return true;
  }
  return false;
}

export const flexOverflowTemplate: PatchTemplate = {
  id: 'flexOverflow',
  apply(input) {
    if (
      input.defect.type !== 'VisualOverlap' &&
      !/overflow|min-w-0|min-width:\s*0|clip/i.test(
        `${input.defect.errorMessage} ${input.defect.visualEvidence?.reason || ''} ${input.defect.rootCause?.suggestedFix || ''}`
      )
    ) {
      return null;
    }

    // Case 1: JSX/HTML Tailwind className/class inside flex layout lacking min-w-0
    const jsxHit = findTargetLinesForFile(input, (line, idx0, allLines) => {
      if (!/\b(?:className|class)=["']([^"']+)["']/.test(line)) return false;
      if (/\bmin-w-0\b/.test(line)) return false;
      return /\bflex-1\b|\bshrink\b/.test(line) || hasFlexParentNearby(allLines, idx0);
    });

    if (jsxHit) {
      const line = jsxHit.lines[jsxHit.lineIndex0];
      const updated = line.replace(/(\b(?:className|class)=["'])([^"']+)(["'])/, '$1$2 min-w-0$3');
      if (updated !== line) {
        const diff = buildUnifiedDiffForLines(
          jsxHit.file,
          input.sourceFiles[jsxHit.file],
          jsxHit.lineIndex0,
          1,
          [updated]
        );
        return {
          templateId: 'flexOverflow',
          file: jsxHit.file,
          diff,
          rationale: 'Added min-w-0 utility on flex child to prevent horizontal overflow',
        };
      }
    }

    // Case 2: CSS stylesheet rule with flex: 1 / flex-grow / flex child missing min-width: 0
    const cssHit = findTargetLinesForFile(input, (line, idx0, allLines) => {
      if (/\.css$/i.test(input.resolvedFrames[0]?.file || '') || /flex\s*:/.test(line)) {
        const nextLine = allLines[idx0 + 1] || '';
        return (
          /^\s*flex\s*:\s*1\b|^\s*display\s*:\s*flex\b/i.test(line) &&
          !/min-width\s*:\s*0/i.test(line) &&
          !/min-width\s*:\s*0/i.test(nextLine)
        );
      }
      return false;
    });

    if (cssHit) {
      const line = cssHit.lines[cssHit.lineIndex0];
      const indentMatch = line.match(/^(\s*)/);
      const indent = indentMatch?.[1] ?? '';
      const diff = buildUnifiedDiffForLines(
        cssHit.file,
        input.sourceFiles[cssHit.file],
        cssHit.lineIndex0,
        1,
        [line, `${indent}min-width: 0;`]
      );
      return {
        templateId: 'flexOverflow',
        file: cssHit.file,
        diff,
        rationale: 'Added min-width: 0 on overflowing flex container/child CSS rule',
      };
    }

    return null;
  },
};
