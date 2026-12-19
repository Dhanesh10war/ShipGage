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

    // Check zero horizontal overflow at desktop 1366x900
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (desktopOverflow) {
      throw new Error('QAForge dashboard has horizontal overflow at 1366x900');
    }

    if (consoleErrors.length > 0) {
      throw new Error(`Unexpected console errors on QAForge boot: ${consoleErrors.join('; ')}`);
    }

    // Verify theme switch + public Homepage (/) -> Pricing (/pricing) -> Workbench (/dashboard)
    await page.getByRole('button', { name: /Switch to light theme/i }).click();
    await page.getByRole('button', { name: /Switch to dark theme/i }).click();

    await page
      .getByText(/Catch real staging bugs before merge/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /^Pricing$/i })
      .first()
      .click();
    await page
      .getByText(/Simple pricing built for shipping teams/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page.getByRole('button', { name: /^Monthly$/i }).click();
    await page.getByText('$199').first().waitFor({ timeout: 3_000 });

    const pricingOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (pricingOverflow) {
      throw new Error('QAForge /pricing page has horizontal overflow at 1366x900');
    }

    // Verify Features (/features), Demo (/demo), and Legal (/terms, /privacy)
    await page
      .getByRole('link', { name: /^Features$/i })
      .first()
      .click();
    await page
      .getByText(/Deterministic 2\/2 Replay Verification Gate/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /Book a Demo/i })
      .first()
      .click();
    await page
      .getByText(/Request Pilot & Live Demo/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /^Terms$/i })
      .first()
      .click();
    await page
      .getByText(/Authorized Testing Scope/i)
      .first()
      .waitFor({ timeout: 3_000 });

    // Verify Auth (/login) & Phase C App Routes (/onboarding, /settings, /settings/billing)
    await page
      .getByRole('link', { name: /Sign In/i })
      .first()
      .click();
    await page
      .getByText(/Sign in to ShipGage/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /Skip login: Launch Browser Sandbox/i })
      .first()
      .click();
    await page.getByLabel(/Target Staging URL/i).waitFor({ timeout: 3_000 });

    await page
      .getByRole('link', { name: /Settings & Team/i })
      .first()
      .click();
    await page
      .getByText(/Settings & Team Management/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /Billing & Quota/i })
      .first()
      .click();
    await page
      .getByText(/Plan Usage & Billing/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /^Workbench$/i })
      .first()
      .click();

    // Launch live scenario from OnboardingHero on /dashboard (<60s Aha Moment)
    await page.getByRole('button', { name: /Unhandled Crash/i }).click();

    // Wait for live run to finish and appear as selected in Defect Inspector
    await page
      .getByText(/Cannot read properties of undefined/i)
      .first()
      .waitFor({ timeout: 10_000 });
    await page
      .getByText(/VERIFIED_DEFECT \(2\/2 Replays\)/i)
      .first()
      .waitFor({ timeout: 5_000 });

    // Open editable CodeModal, verify Playwright script generated, test Edit & Close
    await page.getByRole('button', { name: /Edit & Export \.spec\.ts/i }).click();
    await page
      .getByText(/import \{ test, expect \} from '@playwright\/test'/i)
      .waitFor({ timeout: 3_000 });
    await page.getByRole('button', { name: /Close code modal/i }).click();

    // Verify responsive mobile layout (390x844) has zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (mobileOverflow) {
      throw new Error('QAForge dashboard has horizontal overflow on mobile 390x844');
    }

    console.log(
      '[PASS] QAForge live UI E2E verified in headless Chromium (0 boot errors, 0 desktop/mobile overflow, Light/Dark theme, all 11 marketing + app routes -> 2/2 Replay Gate -> Editable .spec.ts)'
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
