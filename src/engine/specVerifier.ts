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
