import { buildUnifiedDiffForLines } from '../patchDiff';
import { findTargetLinesForFile, sanitizeAttrText, type PatchTemplate } from './types';

function inferAccessibleLabel(line: string, failingLocator: string): string {
  const idMatch = line.match(/\bid=["']([^"']+)["']/i);
  if (idMatch?.[1]) {
    return sanitizeAttrText(idMatch[1].replace(/[-_]+/g, ' '), 'Interactive action');
  }
  const testIdMatch = line.match(/\bdata-testid=["']([^"']+)["']/i);
  if (testIdMatch?.[1]) {
    return sanitizeAttrText(testIdMatch[1].replace(/[-_]+/g, ' '), 'Interactive action');
  }
  const placeholderMatch = line.match(/\bplaceholder=["']([^"']+)["']/i);
  if (placeholderMatch?.[1]) {
    return sanitizeAttrText(placeholderMatch[1], 'Input field');
  }
  const classMatch = line.match(/\b(?:class|className)=["']([^"']+)["']/);
  if (classMatch?.[1]) {
    const token = classMatch[1]
      .split(/\s+/)
      .find((t) => /close|menu|search|submit|save|cart|delete|edit|nav/i.test(t));
    if (token) return sanitizeAttrText(token.replace(/[-_]+/g, ' '), 'Interactive control');
  }
  const locClean = failingLocator
    .replace(/^(page\.|getBy[A-Za-z]+|locator)\(/g, '')
    .replace(/[^\w\s-]/g, ' ');
  return sanitizeAttrText(locClean, 'Interactive control');
}

export const missingAccessibleNameTemplate: PatchTemplate = {
  id: 'missingAccessibleName',
  apply(input) {
    if (
      input.defect.type !== 'A11yViolation' &&
      !/accessible name|aria-label|<label/i.test(input.defect.errorMessage)
    ) {
      return null;
    }
    if (
      /\balt\b/i.test(input.defect.errorMessage) &&
      !/button|link|input/i.test(input.defect.errorMessage)
    ) {
      return null;
    }

    const hit = findTargetLinesForFile(input, (line) => {
      if (/<(?:button|a|input|select|textarea)\b/i.test(line)) {
        if (/\baria-label(?:ledby)?=/i.test(line)) return false;
        // Button or link without inner text, or input without aria-label
        if (/<input\b/i.test(line)) return !/\btype=["']hidden["']/i.test(line);
        return (
          /<(?:button|a)\b[^>]*>\s*(?:<[^>]+>\s*)*<\/(?:button|a)>/i.test(line) ||
          /<(?:button|a)\b[^>]*>$/i.test(line)
        );
      }
      return false;
    });

    if (!hit) return null;
    const line = hit.lines[hit.lineIndex0];

    // Prefer wrapping or associating <label> if <input id="..."> is present cleanly on one line
    const inputIdMatch = line.match(/^(\s*)<input\b([^>]*\bid=["']([^"']+)["'][^>]*)>/i);
    if (inputIdMatch) {
      const indent = inputIdMatch[1];
      const inputId = inputIdMatch[3];
      const labelText = inferAccessibleLabel(line, input.defect.failingLocator);
      const isJsx = /\.(tsx|jsx)$/.test(hit.file);
      const forAttr = isJsx ? 'htmlFor' : 'for';
      const labelLine = `${indent}<label ${forAttr}="${inputId}">${labelText}</label>`;
      const diff = buildUnifiedDiffForLines(
        hit.file,
        input.sourceFiles[hit.file],
        hit.lineIndex0,
        1,
        [labelLine, line]
      );
      return {
        templateId: 'missingAccessibleName',
        file: hit.file,
        diff,
        rationale: `Associated <label ${forAttr}="${inputId}"> for unnamed input control`,
      };
    }

    const label = inferAccessibleLabel(line, input.defect.failingLocator);
    const updated = line.replace(
      /(<(?:button|a|input|select|textarea)\b)/i,
      `$1 aria-label="${label}"`
    );
    if (updated === line) return null;

    const diff = buildUnifiedDiffForLines(
      hit.file,
      input.sourceFiles[hit.file],
      hit.lineIndex0,
      1,
      [updated]
    );
    return {
      templateId: 'missingAccessibleName',
      file: hit.file,
      diff,
      rationale: `Added aria-label="${label}" to interactive control missing accessible name`,
    };
  },
};
