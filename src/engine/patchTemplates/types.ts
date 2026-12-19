import type { DetectedDefect, FixPatchTemplateId, ResolvedSourceFrame } from '../../types';

export interface PatchTemplateInput {
  defect: Pick<
    DetectedDefect,
    | 'id'
    | 'type'
    | 'severity'
    | 'errorMessage'
    | 'failingLocator'
    | 'pageUrl'
    | 'visualEvidence'
    | 'stackTrace'
    | 'rootCause'
  >;
  resolvedFrames: ResolvedSourceFrame[];
  /** Normalized repo-relative file path -> UTF-8 source text at commit SHA */
  sourceFiles: Record<string, string>;
}

export interface PatchTemplateMatch {
  templateId: FixPatchTemplateId;
  file: string;
  diff: string;
  rationale: string;
}

export interface PatchTemplate {
  id: FixPatchTemplateId;
  apply(input: PatchTemplateInput): PatchTemplateMatch | null;
}

/**
 * Resolves the target candidate line index (0-based) for a given file from `resolvedFrames`,
 * searching a small window around the mapped line if needed.
 */
export function findTargetLinesForFile(
  input: PatchTemplateInput,
  predicate: (line: string, index0: number, allLines: string[]) => boolean
): { file: string; lines: string[]; lineIndex0: number } | null {
  const orderedFiles: Array<{ file: string; preferredLine1?: number }> = [];
  const seen = new Set<string>();

  for (const frame of input.resolvedFrames) {
    if (frame.file && Object.prototype.hasOwnProperty.call(input.sourceFiles, frame.file)) {
      orderedFiles.push({ file: frame.file, preferredLine1: frame.line });
      seen.add(frame.file);
    }
  }
  for (const file of Object.keys(input.sourceFiles)) {
    if (!seen.has(file)) {
      orderedFiles.push({ file });
    }
  }

  for (const entry of orderedFiles) {
    const content = input.sourceFiles[entry.file];
    if (typeof content !== 'string') continue;
    const rawLines = content.replace(/\r\n/g, '\n').split('\n');
    if (content.endsWith('\n')) rawLines.pop();

    if (
      entry.preferredLine1 &&
      entry.preferredLine1 >= 1 &&
      entry.preferredLine1 <= rawLines.length
    ) {
      const exactIdx = entry.preferredLine1 - 1;
      if (predicate(rawLines[exactIdx], exactIdx, rawLines)) {
        return { file: entry.file, lines: rawLines, lineIndex0: exactIdx };
      }
      // Check +/- 5 lines around resolved map coordinate (bundle line shifts)
      for (let offset = 1; offset <= 5; offset += 1) {
        if (
          exactIdx - offset >= 0 &&
          predicate(rawLines[exactIdx - offset], exactIdx - offset, rawLines)
        ) {
          return { file: entry.file, lines: rawLines, lineIndex0: exactIdx - offset };
        }
        if (
          exactIdx + offset < rawLines.length &&
          predicate(rawLines[exactIdx + offset], exactIdx + offset, rawLines)
        ) {
          return { file: entry.file, lines: rawLines, lineIndex0: exactIdx + offset };
        }
      }
    }

    for (let i = 0; i < rawLines.length; i += 1) {
      if (predicate(rawLines[i], i, rawLines)) {
        return { file: entry.file, lines: rawLines, lineIndex0: i };
      }
    }
  }

  return null;
}

export function sanitizeAttrText(value: string, fallback: string): string {
  const cleaned = value
    .replace(/["'`<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || fallback;
}
