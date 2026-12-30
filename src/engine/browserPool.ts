import { chromium, type Browser } from 'playwright';
import { resolveChromiumExecutable } from './telemetryCollector';

export const HEADLESS_CHROMIUM_ARGS = [
  '--disable-dev-shm-usage',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-component-update',
  '--disable-sync',
  '--metrics-recording-only',
] as const;

/**
 * Returns tuned Playwright Chromium launch options shared by pooled and one-off audits.
 */
export function getPlaywrightLaunchOptions() {
  const executablePath = resolveChromiumExecutable();
  return {
    headless: true as const,
    args: [...HEADLESS_CHROMIUM_ARGS],
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
  };
}

export interface BrowserPoolOptions {
  /** Recycle warm browser after this many acquisitions to prevent Chromium heap creep. Default 25. */
  maxJobsPerBrowser?: number;
  /** Recycle warm browser after this lifetime in milliseconds. Default 15 min. */
  maxBrowserAgeMs?: number;
  /** Optional custom Playwright launcher (mainly for unit testing). */
  launcher?: () => Promise<Browser>;
}

export interface AcquiredBrowserLease {
  browser: Browser;
  warmReused: boolean;
  acquireMs: number;
  release: () => Promise<void>;
}

export interface BrowserPoolStats {
  activeLeases: number;
  retiredCount: number;
  coldStarts: number;
  warmReuses: number;
  currentBrowserAgeMs: number;
  currentBrowserUses: number;
}

/**
 * Reusable Chromium process pool eliminating 400-900ms OS browser cold-starts per job and per replay.
 * Guarantees each caller creates fresh isolated `BrowserContext` instances while recycling long-lived
 * Chromium processes cleanly once idle after `maxJobsPerBrowser` or `maxBrowserAgeMs`.
 */
export class BrowserPool {
  private readonly maxJobsPerBrowser: number;
  private readonly maxBrowserAgeMs: number;
  private readonly launcher: () => Promise<Browser>;

  private current: {
    browser: Browser;
    launchedAtMs: number;
    uses: number;
    activeLeases: number;
    retired: boolean;
  } | null = null;
  private launchingPromise: Promise<{
    browser: Browser;
    launchedAtMs: number;
    uses: number;
    activeLeases: number;
    retired: boolean;
  }> | null = null;
  private readonly retiredEntries = new Set<{
    browser: Browser;
    activeLeases: number;
  }>();

  private coldStarts = 0;
  private warmReuses = 0;

  constructor(options: BrowserPoolOptions = {}) {
    this.maxJobsPerBrowser = Math.max(1, options.maxJobsPerBrowser ?? 25);
    this.maxBrowserAgeMs = Math.max(1_000, options.maxBrowserAgeMs ?? 15 * 60_000);
    this.launcher =
      options.launcher ??
      (() => {
        return chromium.launch(getPlaywrightLaunchOptions());
      });
  }

  private async launchFreshEntry() {
    if (!this.launchingPromise) {
      this.launchingPromise = (async () => {
        const browser = await this.launcher();
        this.coldStarts += 1;
        return {
          browser,
          launchedAtMs: Date.now(),
          uses: 0,
          activeLeases: 0,
          retired: false,
        };
      })().finally(() => {
        this.launchingPromise = null;
      });
    }
    return this.launchingPromise;
  }

  private isEntryHealthy(
    entry: { browser: Browser; launchedAtMs: number; uses: number; retired: boolean } | null
  ): boolean {
    if (!entry || entry.retired) return false;
    try {
      if (typeof entry.browser.isConnected === 'function' && !entry.browser.isConnected()) {
        return false;
      }
    } catch {
      return false;
    }
    if (entry.uses >= this.maxJobsPerBrowser) return false;
    if (Date.now() - entry.launchedAtMs >= this.maxBrowserAgeMs) return false;
    return true;
  }

  private async retireEntry(entry: {
    browser: Browser;
    activeLeases: number;
    retired?: boolean;
  }): Promise<void> {
    entry.retired = true;
    if (this.current === entry) {
      this.current = null;
    }
    if (entry.activeLeases <= 0) {
      this.retiredEntries.delete(entry);
      await entry.browser.close().catch(() => {});
    } else {
      this.retiredEntries.add(entry);
    }
  }

  async acquire(): Promise<AcquiredBrowserLease> {
    const startMs = performance.now();
    let entry = this.current;
    let warmReused = false;

    if (entry && !this.isEntryHealthy(entry)) {
      await this.retireEntry(entry);
      entry = null;
    }

    if (entry) {
      warmReused = true;
      this.warmReuses += 1;
    } else {
      entry = await this.launchFreshEntry();
      this.current = entry;
    }

    entry.uses += 1;
    entry.activeLeases += 1;
    const acquireMs = Math.round((performance.now() - startMs) * 100) / 100;
    const capturedEntry = entry;
    let released = false;

    return {
      browser: capturedEntry.browser,
      warmReused,
      acquireMs,
      release: async () => {
        if (released) return;
        released = true;
        capturedEntry.activeLeases = Math.max(0, capturedEntry.activeLeases - 1);
        const exhausted =
          capturedEntry.retired ||
          capturedEntry.uses >= this.maxJobsPerBrowser ||
          Date.now() - capturedEntry.launchedAtMs >= this.maxBrowserAgeMs ||
          (typeof capturedEntry.browser.isConnected === 'function' &&
            !capturedEntry.browser.isConnected());
        if (exhausted) {
          await this.retireEntry(capturedEntry);
        }
      },
    };
  }

  async warmup(): Promise<void> {
    if (this.isEntryHealthy(this.current)) return;
    const entry = await this.launchFreshEntry();
    if (!this.current) {
      this.current = entry;
    } else if (entry !== this.current) {
      await entry.browser.close().catch(() => {});
    }
  }

  getStats(): BrowserPoolStats {
    let active = this.current ? this.current.activeLeases : 0;
    for (const r of this.retiredEntries) {
      active += r.activeLeases;
    }
    return {
      activeLeases: active,
      retiredCount: this.retiredEntries.size,
      coldStarts: this.coldStarts,
      warmReuses: this.warmReuses,
      currentBrowserAgeMs: this.current ? Date.now() - this.current.launchedAtMs : 0,
      currentBrowserUses: this.current ? this.current.uses : 0,
    };
  }

  async closeAll(): Promise<void> {
    const toClose: Browser[] = [];
    if (this.current) {
      this.current.retired = true;
      toClose.push(this.current.browser);
      this.current = null;
    }
    for (const r of this.retiredEntries) {
      toClose.push(r.browser);
    }
    this.retiredEntries.clear();
    await Promise.all(toClose.map((b) => b.close().catch(() => {})));
  }
}

export const sharedBrowserPool = new BrowserPool({
  maxJobsPerBrowser: 25,
  maxBrowserAgeMs: 15 * 60_000,
});
