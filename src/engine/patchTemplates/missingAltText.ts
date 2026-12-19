import { buildUnifiedDiffForLines } from '../patchDiff';
import { findTargetLinesForFile, sanitizeAttrText, type PatchTemplate } from './types';

function inferAltText(line: string, failingLocator: string): string {
  const srcMatch = line.match(/\bsrc=["']([^"']+)["']/i);
  if (srcMatch?.[1]) {
    const filePart =
      srcMatch[1]
        .split('/')
        .pop()
        ?.replace(/\.[a-z0-9]+$/i, '') || '';
    const words = filePart.replace(/[-_]+/g, ' ').trim();
    if (words && !/^img$|^image$/i.test(words)) {
      return sanitizeAttrText(words, 'Product preview');
    }
  }
  const ariaMatch = line.match(/\baria-label=["']([^"']+)["']/i);
  if (ariaMatch?.[1]) return sanitizeAttrText(ariaMatch[1], 'Descriptive image');
  const loc = failingLocator.replace(/[^\w\s-]/g, ' ').trim();
  return sanitizeAttrText(loc || 'Product illustration', 'Descriptive image');
}

export const missingAltTextTemplate: PatchTemplate = {
  id: 'missingAltText',
  apply(input) {
    const targetText = `${input.defect.errorMessage} ${input.defect.failingLocator}`;
    if (!/\balt\b|\bimage\b|<img|\bimg\b/i.test(targetText)) {
      return null;
    }

    const hit = findTargetLinesForFile(
      input,
      (line) => /<img\b/i.test(line) && !/\balt\s*=/i.test(line)
    );
    if (!hit) return null;

    const line = hit.lines[hit.lineIndex0];
    const alt = inferAltText(line, input.defect.failingLocator);
    const updated = line.replace(/(<img\b)/i, `$1 alt="${alt}"`);
    if (updated === line) return null;

    const diff = buildUnifiedDiffForLines(
      hit.file,
      input.sourceFiles[hit.file],
      hit.lineIndex0,
      1,
      [updated]
    );
    return {
      templateId: 'missingAltText',
      file: hit.file,
      diff,
      rationale: `Added descriptive alt="${alt}" to <img> element`,
    };
  },
};
