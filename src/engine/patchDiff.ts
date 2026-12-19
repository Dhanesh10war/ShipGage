export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  lines: string[];
  addedLineNumbers: number[];
  removedLineNumbers: number[];
}

export interface ParsedDiffFile {
  oldPath: string;
  newPath: string;
  hunks: DiffHunk[];
  linesChanged: number;
}

export interface ParsedUnifiedDiff {
  files: ParsedDiffFile[];
  totalLinesChanged: number;
}

export interface PatchGuardrailResult {
  valid: boolean;
  reason?: string;
  files: string[];
  linesChanged: number;
  parsed?: ParsedUnifiedDiff;
}

export const MAX_PATCH_FILES = 3;
export const MAX_PATCH_CHANGED_LINES = 40;

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'npm-shrinkwrap.json',
  'cargo.lock',
  'poetry.lock',
  'gemfile.lock',
  'go.sum',
  'composer.lock',
]);

const ENV_OR_CONFIG_PATTERNS: RegExp[] = [
  /(?:^|\/)\.env(?:\.[^/]+)?$/i,
  /(?:^|\/)(?:next|vite|vitest|tailwind|postcss|playwright|webpack|rollup|babel|jest|eslint)\.config\.[^/]+$/i,
  /(?:^|\/)tsconfig(?:\.[^/]+)?\.json$/i,
  /(?:^|\/)(?:\.eslintrc(?:\.[^/]+)?|\.npmrc|\.yarnrc(?:\.yml)?|vercel\.json|netlify\.toml|wrangler\.(?:json|jsonc|toml))$/i,
];

/**
 * Normalizes a repository-relative path and rejects traversal, absolute paths,
 * Windows separators, URL schemes, and control characters.
 */
export function normalizePatchRepoPath(rawPath: string): {
  valid: boolean;
  path?: string;
  reason?: string;
} {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed || trimmed === '/dev/null') {
    return { valid: false, reason: 'Empty or /dev/null patch file path is not allowed' };
  }
  if (/[\0\r\n]/.test(trimmed) || trimmed.includes('\\')) {
    return { valid: false, reason: `Unsafe path characters in "${trimmed}"` };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return { valid: false, reason: `Protocol scheme is not permitted in path "${trimmed}"` };
  }
  if (trimmed.startsWith('/')) {
    return { valid: false, reason: `Absolute patch path rejected: "${trimmed}"` };
  }
  const stripped = trimmed.replace(/^(?:a|b)\//, '').replace(/^\.\//, '');
  const segments = stripped.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return { valid: false, reason: `Path traversal or empty segment rejected in "${trimmed}"` };
  }
  return { valid: true, path: segments.join('/') };
}

/**
 * Parses a unified diff string into structured file entries, hunks, and changed line numbers.
 */
export function parseUnifiedDiff(diffText: string): {
  ok: boolean;
  reason?: string;
  parsed?: ParsedUnifiedDiff;
} {
  const raw = String(diffText || '').replace(/\r\n/g, '\n');
  if (!raw.trim()) {
    return { ok: false, reason: 'Patch diff is empty' };
  }
  if (/^GIT binary patch$/m.test(raw)) {
    return { ok: false, reason: 'Binary patches are not allowed' };
  }

  const lines = raw.split('\n');
  const files: ParsedDiffFile[] = [];
  let currentFile: ParsedDiffFile | null = null;
  let currentHunk: DiffHunk | null = null;
  let curOldLine = 0;
  let curNewLine = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (line.startsWith('diff --git ')) {
      currentHunk = null;
      continue;
    }
    if (
      line.startsWith('index ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ')
    ) {
      continue;
    }

    if (line.startsWith('--- ')) {
      const oldRaw = line.slice(4).split('\t')[0].trim();
      const nextLine = lines[i + 1] ?? '';
      if (!nextLine.startsWith('+++ ')) {
        return { ok: false, reason: `Missing +++ header after "${line}"` };
      }
      const newRaw = nextLine.slice(4).split('\t')[0].trim();
      i += 1;

      const normOld = normalizePatchRepoPath(oldRaw);
      if (!normOld.valid || !normOld.path) {
        return { ok: false, reason: normOld.reason };
      }
      const normNew = normalizePatchRepoPath(newRaw);
      if (!normNew.valid || !normNew.path) {
        return { ok: false, reason: normNew.reason };
      }
      if (normOld.path !== normNew.path) {
        return {
          ok: false,
          reason: `File rename/mismatch disallowed (${normOld.path} -> ${normNew.path})`,
        };
      }

      currentFile = {
        oldPath: normOld.path,
        newPath: normNew.path,
        hunks: [],
        linesChanged: 0,
      };
      files.push(currentFile);
      currentHunk = null;
      continue;
    }

    if (line.startsWith('@@ ')) {
      if (!currentFile) {
        return { ok: false, reason: 'Found hunk header before file header' };
      }
      const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (!match) {
        return { ok: false, reason: `Invalid unified diff hunk header: "${line}"` };
      }
      const oldStart = Number(match[1]);
      const oldCount = match[2] !== undefined ? Number(match[2]) : 1;
      const newStart = Number(match[3]);
      const newCount = match[4] !== undefined ? Number(match[4]) : 1;
      currentHunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        header: line,
        lines: [],
        addedLineNumbers: [],
        removedLineNumbers: [],
      };
      currentFile.hunks.push(currentHunk);
      curOldLine = oldStart;
      curNewLine = newStart;
      continue;
    }

    if (line === '' && i === lines.length - 1) {
      continue;
    }

    if (line === '\\ No newline at end of file') {
      if (currentHunk) currentHunk.lines.push(line);
      continue;
    }

    if (!currentHunk || !currentFile) {
      return { ok: false, reason: `Unexpected line outside diff hunk: "${line}"` };
    }

    if (line.startsWith('+')) {
      currentHunk.lines.push(line);
      currentHunk.addedLineNumbers.push(curNewLine);
      curNewLine += 1;
      currentFile.linesChanged += 1;
    } else if (line.startsWith('-')) {
      currentHunk.lines.push(line);
      currentHunk.removedLineNumbers.push(curOldLine);
      curOldLine += 1;
      currentFile.linesChanged += 1;
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push(line);
      curOldLine += 1;
      curNewLine += 1;
    } else {
      return { ok: false, reason: `Invalid hunk content line prefix: "${line}"` };
    }
  }

  if (files.length === 0) {
    return { ok: false, reason: 'No valid unified diff file headers found' };
  }
  for (const file of files) {
    if (file.hunks.length === 0) {
      return { ok: false, reason: `Patch for "${file.newPath}" contains zero hunks` };
    }
    if (file.linesChanged === 0) {
      return { ok: false, reason: `Patch for "${file.newPath}" changes zero lines` };
    }
  }

  const totalLinesChanged = files.reduce((sum, f) => sum + f.linesChanged, 0);
  return { ok: true, parsed: { files, totalLinesChanged } };
}

function fileHunkTouchesPackageJsonScripts(file: ParsedDiffFile, sourceContent?: string): boolean {
  const joinedLines = file.hunks.flatMap((h) => h.lines).join('\n');
  if (/"scripts"\s*:/.test(joinedLines)) {
    return true;
  }
  if (!sourceContent) {
    return false;
  }
  const srcLines = sourceContent.replace(/\r\n/g, '\n').split('\n');
  let scriptsStart = -1;
  let scriptsEnd = -1;
  let braceDepth = 0;
  for (let i = 0; i < srcLines.length; i += 1) {
    const l = srcLines[i];
    if (scriptsStart === -1) {
      if (/"scripts"\s*:\s*\{/.test(l)) {
        scriptsStart = i + 1;
        braceDepth = (l.match(/\{/g)?.length || 0) - (l.match(/\}/g)?.length || 0);
        if (braceDepth <= 0) {
          scriptsEnd = i + 1;
          break;
        }
      }
    } else {
      braceDepth += (l.match(/\{/g)?.length || 0) - (l.match(/\}/g)?.length || 0);
      if (braceDepth <= 0) {
        scriptsEnd = i + 1;
        break;
      }
    }
  }
  if (scriptsStart === -1) return false;
  if (scriptsEnd === -1) scriptsEnd = srcLines.length;

  for (const hunk of file.hunks) {
    for (const ln of [...hunk.removedLineNumbers, ...hunk.addedLineNumbers]) {
      if (ln >= scriptsStart && ln <= scriptsEnd) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Checks whether a normalized repo-relative file path (and optionally its edited package.json
 * hunks) falls under QAForge's security denylist.
 */
export function checkDenylistedPatchTarget(
  file: ParsedDiffFile,
  sourceFiles?: Record<string, string>
): { denylisted: boolean; reason?: string } {
  const path = file.newPath;
  const lower = path.toLowerCase();
  const base = lower.split('/').pop() || lower;

  if (/(?:^|\/)\.github\//i.test(path)) {
    return {
      denylisted: true,
      reason: `Denylisted path "${path}": editing .github/** workflows or configs is forbidden`,
    };
  }
  if (LOCKFILE_BASENAMES.has(base)) {
    return {
      denylisted: true,
      reason: `Denylisted path "${path}": lockfiles cannot be modified by automated patches`,
    };
  }
  if (ENV_OR_CONFIG_PATTERNS.some((re) => re.test(path))) {
    return {
      denylisted: true,
      reason: `Denylisted path "${path}": env and build/security config files cannot be modified`,
    };
  }
  if (base === 'package.json') {
    if (fileHunkTouchesPackageJsonScripts(file, sourceFiles?.[path])) {
      return {
        denylisted: true,
        reason: `Denylisted target "${path}": modifying package.json scripts is forbidden`,
      };
    }
  }
  return { denylisted: false };
}

/**
 * Enforces all Wave 3 patch guardrails for both deterministic templates and model-generated diffs.
 */
export function validatePatchGuardrails(
  diffText: string,
  options: {
    allowedFiles?: string[];
    sourceFiles?: Record<string, string>;
    maxFiles?: number;
    maxChangedLines?: number;
  } = {}
): PatchGuardrailResult {
  const maxFiles = options.maxFiles ?? MAX_PATCH_FILES;
  const maxChangedLines = options.maxChangedLines ?? MAX_PATCH_CHANGED_LINES;

  const parsedRes = parseUnifiedDiff(diffText);
  if (!parsedRes.ok || !parsedRes.parsed) {
    return {
      valid: false,
      reason: parsedRes.reason || 'Invalid unified diff',
      files: [],
      linesChanged: 0,
    };
  }

  const parsed = parsedRes.parsed;
  const filePaths = parsed.files.map((f) => f.newPath);

  if (parsed.files.length > maxFiles) {
    return {
      valid: false,
      reason: `Patch touches ${parsed.files.length} files (limit: ${maxFiles})`,
      files: filePaths,
      linesChanged: parsed.totalLinesChanged,
      parsed,
    };
  }

  if (parsed.totalLinesChanged > maxChangedLines) {
    return {
      valid: false,
      reason: `Patch modifies ${parsed.totalLinesChanged} lines (limit: ${maxChangedLines})`,
      files: filePaths,
      linesChanged: parsed.totalLinesChanged,
      parsed,
    };
  }

  for (const file of parsed.files) {
    const denyCheck = checkDenylistedPatchTarget(file, options.sourceFiles);
    if (denyCheck.denylisted) {
      return {
        valid: false,
        reason: denyCheck.reason,
        files: filePaths,
        linesChanged: parsed.totalLinesChanged,
        parsed,
      };
    }
  }

  if (options.allowedFiles && options.allowedFiles.length > 0) {
    const normalizedAllowed = new Set(
      options.allowedFiles
        .map((p) => normalizePatchRepoPath(p))
        .filter((r) => r.valid && r.path)
        .map((r) => r.path as string)
    );
    for (const file of filePaths) {
      if (!normalizedAllowed.has(file)) {
        return {
          valid: false,
          reason: `File "${file}" is not present in resolved stack trace or DOM source map`,
          files: filePaths,
          linesChanged: parsed.totalLinesChanged,
          parsed,
        };
      }
    }
  }

  return {
    valid: true,
    files: filePaths,
    linesChanged: parsed.totalLinesChanged,
    parsed,
  };
}

/**
 * Generates a valid git-compatible unified diff for replacing `[editStart0, editStart0 + deleteCount)`
 * lines in `sourceContent` with `replacementLines`.
 */
export function buildUnifiedDiffForLines(
  filePath: string,
  sourceContent: string,
  editStart0: number,
  deleteCount: number,
  replacementLines: string[],
  contextSize = 3
): string {
  const norm = normalizePatchRepoPath(filePath);
  if (!norm.valid || !norm.path) {
    throw new Error(norm.reason || `Invalid file path: ${filePath}`);
  }
  const normalizedContent = sourceContent.replace(/\r\n/g, '\n');
  const endsWithNewline = normalizedContent.endsWith('\n');
  const rawLines = normalizedContent.split('\n');
  if (endsWithNewline) {
    rawLines.pop();
  }

  const safeStart = Math.max(0, Math.min(editStart0, rawLines.length));
  const safeDelete = Math.max(0, Math.min(deleteCount, rawLines.length - safeStart));
  const ctxBeforeStart = Math.max(0, safeStart - contextSize);
  const ctxAfterEnd = Math.min(rawLines.length, safeStart + safeDelete + contextSize);

  const hunkLines: string[] = [];
  for (let i = ctxBeforeStart; i < safeStart; i += 1) {
    hunkLines.push(` ${rawLines[i]}`);
  }
  for (let i = safeStart; i < safeStart + safeDelete; i += 1) {
    hunkLines.push(`-${rawLines[i]}`);
  }
  for (const rep of replacementLines) {
    hunkLines.push(`+${rep}`);
  }
  for (let i = safeStart + safeDelete; i < ctxAfterEnd; i += 1) {
    hunkLines.push(` ${rawLines[i]}`);
  }

  const oldCount = ctxAfterEnd - ctxBeforeStart;
  const newCount = oldCount - safeDelete + replacementLines.length;
  const oldStart1 = oldCount === 0 ? ctxBeforeStart : ctxBeforeStart + 1;
  const newStart1 = newCount === 0 ? ctxBeforeStart : ctxBeforeStart + 1;

  return [
    `--- a/${norm.path}`,
    `+++ b/${norm.path}`,
    `@@ -${oldStart1},${oldCount} +${newStart1},${newCount} @@`,
    ...hunkLines,
    '',
  ].join('\n');
}
