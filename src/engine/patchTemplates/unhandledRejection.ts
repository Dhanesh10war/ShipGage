import { buildUnifiedDiffForLines } from '../patchDiff';
import { findTargetLinesForFile, type PatchTemplate } from './types';

function hasEnclosingTry(lines: string[], idx0: number): boolean {
  for (let i = idx0 - 1; i >= Math.max(0, idx0 - 8); i -= 1) {
    if (/\btry\s*\{/.test(lines[i])) return true;
    if (/^\s*(?:async\s+)?function\b|=>\s*\{/.test(lines[i])) break;
  }
  return false;
}

export const unhandledRejectionTemplate: PatchTemplate = {
  id: 'unhandledRejection',
  apply(input) {
    if (
      input.defect.type !== 'Console' &&
      input.defect.type !== 'Network500' &&
      !/unhandled|rejection|promise|fetch|network/i.test(input.defect.errorMessage)
    ) {
      return null;
    }

    const hit = findTargetLinesForFile(input, (line, idx0, allLines) => {
      if (hasEnclosingTry(allLines, idx0)) return false;
      if (/\.catch\s*\(/.test(line)) return false;
      return /\bawait\b.+;\s*$/.test(line) || /\bfetch\s*\(.+\)\s*;?\s*$/.test(line);
    });
    if (!hit) return null;

    const line = hit.lines[hit.lineIndex0];
    const indentMatch = line.match(/^(\s*)/);
    const indent = indentMatch?.[1] ?? '';
    const inner = line.trim();

    if (/^await\b|^\s*(?:const|let|var)\s+.+=\s*await\b/.test(inner)) {
      const replacement = [
        `${indent}try {`,
        `${indent}  ${inner}`,
        `${indent}} catch (err) {`,
        `${indent}  console.error('Handled async failure:', err);`,
        `${indent}}`,
      ];
      // Check `const x = await ...;` case: declare `let x` if referenced below would fail; fallback safely when side-effect await or wrapped
      if (/^(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(await\s+.+);?$/.test(inner)) {
        const declMatch = inner.match(
          /^(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(await\s+[^;]+);?$/
        );
        if (declMatch) {
          const varName = declMatch[1];
          const expr = declMatch[2];
          const safeReplacement = [
            `${indent}let ${varName};`,
            `${indent}try {`,
            `${indent}  ${varName} = ${expr};`,
            `${indent}} catch (err) {`,
            `${indent}  console.error('Handled async failure:', err);`,
            `${indent}}`,
          ];
          const diff = buildUnifiedDiffForLines(
            hit.file,
            input.sourceFiles[hit.file],
            hit.lineIndex0,
            1,
            safeReplacement
          );
          return {
            templateId: 'unhandledRejection',
            file: hit.file,
            diff,
            rationale: `Wrapped awaited expression for "${varName}" in try/catch to prevent unhandled rejection`,
          };
        }
      }

      const diff = buildUnifiedDiffForLines(
        hit.file,
        input.sourceFiles[hit.file],
        hit.lineIndex0,
        1,
        replacement
      );
      return {
        templateId: 'unhandledRejection',
        file: hit.file,
        diff,
        rationale: 'Wrapped awaited call in try/catch to handle async rejection',
      };
    }

    // Promise expression without await (e.g. fetch(...);)
    const stripped = inner.replace(/;\s*$/, '');
    const withCatch = `${indent}${stripped}.catch((err) => console.error('Handled async failure:', err));`;
    const diff = buildUnifiedDiffForLines(
      hit.file,
      input.sourceFiles[hit.file],
      hit.lineIndex0,
      1,
      [withCatch]
    );
    return {
      templateId: 'unhandledRejection',
      file: hit.file,
      diff,
      rationale: 'Attached .catch() rejection handler to promise chain',
    };
  },
};
