import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function resolveChromiumExecutable() {
  const defaultPath = chromium.executablePath();
  if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-'));
    for (const dir of dirs) {
      const candidate = path.join(cacheDir, dir, 'chrome-linux64', 'chrome');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

async function main() {
  const previewServer = await preview({
    root: projectRoot,
    preview: { host: '127.0.0.1', port: 4175, strictPort: true },
  });

  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    /** @type {string[]} */
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('http://127.0.0.1:4175', { waitUntil: 'networkidle' });

    // Check zero horizontal overflow on QAForge dashboard
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (hasOverflow) {
      throw new Error('QAForge dashboard has horizontal overflow at 1366x900');
    }

    if (consoleErrors.length > 0) {
      throw new Error(`Unexpected console errors on QAForge boot: ${consoleErrors.join('; ')}`);
    }

    // Select Console Crash App and run live in-browser sandbox audit
    await page.selectOption('#project-switcher', 'proj-mock-console-crash');
    await page.getByRole('button', { name: /Run Audit/i }).click();

    // Wait for live run to finish and appear as selected in Defect Inspector
    await page
      .getByText(/Cannot read properties of undefined/i)
      .first()
      .waitFor({ timeout: 10_000 });
    await page
      .getByText(/VERIFIED_DEFECT \(2\/2 Replays\)/i)
      .first()
      .waitFor({ timeout: 5_000 });

    // Open Code Exporter modal and verify Playwright script generated
    await page.getByRole('button', { name: /Export \.spec\.ts/i }).click();
    await page
      .getByText(/import \{ test, expect \} from '@playwright\/test'/i)
      .waitFor({ timeout: 3_000 });
    await page.getByRole('button', { name: /Close code exporter/i }).click();

    console.log(
      '[PASS] QAForge live UI E2E verified in headless Chromium (0 boot console errors, 0 overflow, live Browser Sandbox audit + 2/2 Replay Gate + .spec.ts export passed)'
    );
  } finally {
    await browser.close();
    previewServer.httpServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
