import type { A11yNode, CrawlNode } from '../types';

export const HARD_MAX_PAGES = 50;
export const HARD_MAX_DEPTH = 5;
export const HARD_MAX_DURATION_MS = 10 * 60 * 1000;

export interface PageTransition {
  fromHash: string;
  toHash: string;
  actionLocator: string;
  actionLabel: string;
}

/**
 * Computes a deterministic 64-bit FNV-1a hex hash of Pathname + Normalized Semantic A11y Tree
 * to prevent infinite crawler loops and circular SPA navigation.
 */
export function computeStateHash(pathname: string, nodes: A11yNode[]): string {
  const normalizedPath = pathname.trim() || '/';
  const signatureTokens = nodes
    .map((n) => `${n.role}:${n.name.trim().toLowerCase()}:${n.disabled ? '1' : '0'}`)
    .sort()
    .join('|');
  const payload = `${normalizedPath}::${signatureTokens}`;

  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

/**
 * Graph State Machine tracking unique page states, directed transitions,
 * and hard execution ceilings (50 pages / 10 minutes).
 */
export class PageGraph {
  private readonly visited = new Map<string, CrawlNode>();
  private readonly transitions: PageTransition[] = [];
  private readonly maxPages: number;
  private readonly maxDepth: number;
  private readonly maxDurationMs: number;
  private readonly startedAtMs: number;

  constructor(
    options: {
      maxPages?: number;
      maxDepth?: number;
      maxDurationMs?: number;
      startedAtMs?: number;
    } = {}
  ) {
    this.maxPages = Math.min(options.maxPages ?? HARD_MAX_PAGES, HARD_MAX_PAGES);
    this.maxDepth = Math.min(options.maxDepth ?? HARD_MAX_DEPTH, HARD_MAX_DEPTH);
    this.maxDurationMs = Math.min(
      options.maxDurationMs ?? HARD_MAX_DURATION_MS,
      HARD_MAX_DURATION_MS
    );
    this.startedAtMs = options.startedAtMs ?? Date.now();
  }

  getMaxDepth(): number {
    return this.maxDepth;
  }

  canVisitDepth(depth: number): boolean {
    return depth >= 0 && depth <= this.maxDepth;
  }

  hasExceededBudget(nowMs = Date.now()): boolean {
    if (this.visited.size >= this.maxPages) return true;
    if (nowMs - this.startedAtMs >= this.maxDurationMs) return true;
    return false;
  }

  hasVisited(stateHash: string): boolean {
    return this.visited.has(stateHash);
  }

  registerState(params: { url: string; title: string; depth: number; a11yNodes: A11yNode[] }): {
    node: CrawlNode;
    isNew: boolean;
  } {
    let pathname: string;
    try {
      const parsed = new URL(params.url);
      pathname = `${parsed.pathname}${parsed.hash || ''}`;
    } catch {
      pathname = params.url || '/';
    }

    const stateHash = computeStateHash(pathname, params.a11yNodes);
    const existing = this.visited.get(stateHash);
    if (existing) {
      return { node: existing, isNew: false };
    }

    const node: CrawlNode = {
      stateHash,
      url: params.url,
      pathname,
      title: params.title,
      depth: params.depth,
      a11yNodes: params.a11yNodes,
      discoveredAt: new Date().toISOString(),
    };
    this.visited.set(stateHash, node);
    return { node, isNew: true };
  }

  recordTransition(transition: PageTransition): void {
    const duplicate = this.transitions.some(
      (t) =>
        t.fromHash === transition.fromHash &&
        t.toHash === transition.toHash &&
        t.actionLocator === transition.actionLocator
    );
    if (!duplicate) {
      this.transitions.push(transition);
    }
  }

  getNodes(): CrawlNode[] {
    return Array.from(this.visited.values());
  }

  getTransitions(): PageTransition[] {
    return [...this.transitions];
  }

  getVisitedCount(): number {
    return this.visited.size;
  }
}
