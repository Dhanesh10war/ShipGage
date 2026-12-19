import crypto from 'node:crypto';
import { parseStorageState } from './authInjector';

export interface CachedSetupEntry {
  storageStateOption: ReturnType<typeof parseStorageState>['storageState'] | undefined;
  cookieCount: number;
  localStorageKeyCount: number;
  authDigest: string;
  cachedAtMs: number;
}

export interface CrawlSetupCacheStats {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
}

/**
 * Tenant/project-scoped bounded LRU+TTL cache for invariant setup steps (decrypted storageState
 * normalization & auth header parsing), preventing repetitive CPU work on consecutive commit runs.
 */
export class CrawlSetupCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, CachedSetupEntry>();
  private hits = 0;
  private misses = 0;

  constructor(options: { maxEntries?: number; ttlMs?: number } = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 256);
    this.ttlMs = Math.max(1_000, options.ttlMs ?? 5 * 60_000);
  }

  private buildKey(projectId: string, baseUrl: string, rawStorageJson: string): string {
    const authDigest = crypto.createHash('sha256').update(rawStorageJson).digest('hex');
    return `${projectId}|${baseUrl}|${authDigest}`;
  }

  getOrParseAuth(projectId: string, baseUrl: string, rawStorageJson: string): CachedSetupEntry {
    const key = this.buildKey(projectId, baseUrl, rawStorageJson);
    const now = Date.now();
    const hit = this.entries.get(key);
    if (hit && now - hit.cachedAtMs < this.ttlMs) {
      // Refresh LRU position
      this.entries.delete(key);
      this.entries.set(key, hit);
      this.hits += 1;
      return hit;
    }
    if (hit) {
      this.entries.delete(key);
    }

    this.misses += 1;
    const parsed = parseStorageState(rawStorageJson, baseUrl);
    const entry: CachedSetupEntry = {
      storageStateOption:
        parsed.cookieCount > 0 || parsed.localStorageKeyCount > 0 ? parsed.storageState : undefined,
      cookieCount: parsed.cookieCount,
      localStorageKeyCount: parsed.localStorageKeyCount,
      authDigest: key.split('|')[2] || '',
      cachedAtMs: now,
    };

    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    this.entries.set(key, entry);
    return entry;
  }

  getStats(): CrawlSetupCacheStats {
    return {
      size: this.entries.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
    };
  }

  clear(): void {
    this.entries.clear();
  }
}

export const sharedCrawlSetupCache = new CrawlSetupCache({
  maxEntries: 256,
  ttlMs: 5 * 60_000,
});
