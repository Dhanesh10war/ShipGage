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

    // Verify JSON-LD structured data parses cleanly under CSP
    const jsonLdValid = await page.evaluate(() => {
      const tag = document.querySelector('script[type="application/ld+json"]');
      if (!tag?.textContent) return false;
      const parsed = JSON.parse(tag.textContent);
      return Array.isArray(parsed['@graph']) && parsed['@graph'].length >= 3;
    });
    if (!jsonLdValid) {
      throw new Error('Missing or invalid JSON-LD structured data in document head');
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

    // Verify Platform (/platform & alias /features), Docs (/docs), Security (/security), Demo (/demo), and Legal (/terms, /privacy)
    await page
      .getByRole('link', { name: /^Platform$/i })
      .first()
      .click();
    await page
      .getByText(/Deterministic 2\/2 Replay Verification Gate/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /^Docs$/i })
      .first()
      .click();
    await page
      .getByText(/Quickstart & Technical Manual/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /^Security$/i })
      .first()
      .click();
    await page
      .getByText(/Isolation by construction/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /^Demo$/i })
      .first()
      .click();
    await page
      .getByText(/Request Pilot & Live Demo/i)
      .first()
      .waitFor({ timeout: 3_000 });
    await page
      .getByRole('link', { name: /Terms of Service/i })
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

    // Verify responsive desktop (1440x900), laptop (1024x768), tablet (768x1024), and mobile (375x812)
    // across all core pages with zero horizontal overflow
    for (const vp of [
      { label: 'desktop-1440', width: 1440, height: 900 },
      { label: 'laptop-1024', width: 1024, height: 768 },
      { label: 'tablet-768', width: 768, height: 1024 },
      { label: 'mobile-375', width: 375, height: 812 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const routePath of ['/', '/platform', '/docs', '/security', '/pricing', '/dashboard']) {
        await page.goto(`http://127.0.0.1:4175${routePath}`, { waitUntil: 'domcontentloaded' });
        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth
        );
        if (hasOverflow) {
          throw new Error(`ShipGage route "${routePath}" overflows horizontally at ${vp.label}`);
        }
      }
    }

    // Verify real branded 404 and 500 system routes
    await page.goto('http://127.0.0.1:4175/non-existent-route-check', {
      waitUntil: 'networkidle',
    });
    await page.getByText(/Route Not Found/i).waitFor({ timeout: 3_000 });
    await page.getByText(/HTTP 404/i).waitFor({ timeout: 3_000 });

    await page.goto('http://127.0.0.1:4175/500', {
      waitUntil: 'networkidle',
    });
    await page.getByText(/Unexpected Runtime Fault/i).waitFor({ timeout: 3_000 });
    await page.getByText(/HTTP 500/i).waitFor({ timeout: 3_000 });

    // Verify throttled Slow-3G + CPU 4x load resilience on /dashboard
    const cdpSession = await page.context().newCDPSession(page);
    await cdpSession.send('Network.enable');
    await cdpSession.send('Network.emulateNetworkConditions', {
      offline: false,
      downloadThroughput: (500 * 1024) / 8,
      uploadThroughput: (500 * 1024) / 8,
      latency: 400,
    });
    await cdpSession.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto('http://127.0.0.1:4175/dashboard', { waitUntil: 'domcontentloaded' });
    await page.getByLabel(/Target Staging URL/i).waitFor({ timeout: 15_000 });
    await cdpSession.send('Network.emulateNetworkConditions', {
      offline: false,
      downloadThroughput: -1,
      uploadThroughput: -1,
      latency: 0,
    });
    await cdpSession.send('Emulation.setCPUThrottlingRate', { rate: 1 });

    if (consoleErrors.length > 0) {
      throw new Error(`Unexpected console/page errors during UI E2E: ${consoleErrors.join('; ')}`);
    }

    console.log(
      '[PASS] ShipGage live UI E2E verified in headless Chromium (0 console errors, desktop/tablet/mobile 0 overflow, JSON-LD valid, 404 route, Slow-3G dashboard, 2/2 Replay Gate -> Editable .spec.ts)'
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
