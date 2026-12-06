import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveChromiumExecutable } from './telemetryCollector';

const execFileAsync = promisify(execFile);

export interface VerifySpecResult {
  passed: boolean;
  durationMs: number;
  summary: string;
  output: string;
}

const FORBIDDEN_SPEC_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\bnode:/i,
    reason: 'Direct node:* module imports are forbidden in Playwright verification specs.',
  },
  {
    pattern:
      /['"`](child_process|fs|os|net|http|https|vm|worker_threads|cluster|dgram|dns|tls)['"`]/,
    reason: 'Arbitrary Node built-in module imports are forbidden.',
  },
  { pattern: /\brequire\s*\(/, reason: 'Dynamic require() calls are forbidden.' },
  {
    pattern: /\b(?:eval|Function)\s*\(/,
    reason: 'Dynamic code evaluation (eval/Function) is forbidden.',
  },
  {
    pattern: /\bprocess\s*\.\s*(?:env|exit|kill|mainModule|binding|dlopen)/,
    reason: 'Node process introspection/control is forbidden.',
  },
];

/**
 * Validates that user-edited Playwright `.spec.ts` code contains only Playwright browser test constructs
 * before running `@playwright/test` in a subprocess.
 */
export function validatePlaywrightSpecSafety(
  codeContent: string
): { valid: true } | { valid: false; reason: string } {
  const trimmed = codeContent.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Script content is empty.' };
  }
  if (trimmed.length > 100_000) {
    return { valid: false, reason: 'Script exceeds 100KB safety limit.' };
  }
  if (!trimmed.includes('@playwright/test')) {
    return { valid: false, reason: "Spec must import from '@playwright/test'." };
  }
  for (const rule of FORBIDDEN_SPEC_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { valid: false, reason: rule.reason };
    }
  }
  return { valid: true };
}

/**
 * Executes a standalone Playwright `.spec.ts` file inside an isolated temporary workspace
 * directory using the local `@playwright/test` runner and headless Chromium.
 */
export async function verifyPlaywrightSpecCode(params: {
  fileName: string;
  codeContent: string;
  projectRoot?: string;
  timeoutMs?: number;
}): Promise<VerifySpecResult> {
  const safety = validatePlaywrightSpecSafety(params.codeContent);
  if (!safety.valid) {
    return {
      passed: false,
      durationMs: 0,
      summary: `Blocked unsafe verification script: ${safety.reason}`,
      output: safety.reason,
    };
  }

  const root = params.projectRoot ?? process.cwd();
  const playwrightBin = path.join(root, 'node_modules', '.bin', 'playwright');
  if (!fs.existsSync(playwrightBin)) {
    throw new Error('Playwright CLI binary not found in node_modules/.bin/playwright');
  }

  const safeFile =
    path.basename(params.fileName || 'qaforge-verify.spec.ts').replace(/[^A-Za-z0-9_.-]/g, '-') ||
    'qaforge-verify.spec.ts';
  const finalFileName = safeFile.endsWith('.spec.ts') ? safeFile : `${safeFile}.spec.ts`;

  const tmpDir = fs.mkdtempSync(path.join(root, '.qaforge-verify-'));
  const specPath = path.join(tmpDir, finalFileName);
  const configPath = path.join(tmpDir, 'playwright.config.mjs');
  const executablePath = resolveChromiumExecutable();
  const startedAt = Date.now();

  try {
    fs.writeFileSync(specPath, params.codeContent, 'utf8');
    fs.writeFileSync(
      configPath,
      `export default {\n  timeout: 25000,\n  use: {\n    headless: true,\n    launchOptions: ${executablePath ? JSON.stringify({ executablePath }) : '{}'},\n  },\n};\n`,
      'utf8'
    );

    const { stdout, stderr } = await execFileAsync(
      playwrightBin,
      ['test', specPath, '--config', configPath],
      {
        cwd: root,
        timeout: params.timeoutMs ?? 45_000,
      }
    );
    const combined = `${stdout}\n${stderr}`.trim();
    const passed = /\b1 passed\b/.test(combined);
    return {
      passed,
      durationMs: Date.now() - startedAt,
      summary: passed
        ? 'Playwright test executed cleanly (1 passed).'
        : 'Test did not report pass.',
      output: combined.slice(-3000),
    };
  } catch (err) {
    const execErr = err as { stdout?: string; stderr?: string; message?: string };
    const combined =
      `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`.trim();
    return {
      passed: false,
      durationMs: Date.now() - startedAt,
      summary: 'Playwright test failed or detected the regression.',
      output: combined.slice(-3000),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
