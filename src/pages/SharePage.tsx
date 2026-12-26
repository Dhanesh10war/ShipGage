import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Film,
  Moon,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { BRAND } from '../config/brand';
import { toSafeMediaUrl } from '../lib/safeUrl';
import type { ShareSnapshotPayload } from '../types';

interface SharePageProps {
  token: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  apiBaseUrl?: string;
  snapshotOverride?: ShareSnapshotPayload | null;
}

export function SharePage({
  token,
  theme,
  onToggleTheme,
  apiBaseUrl,
  snapshotOverride,
}: SharePageProps) {
  const [fetched, setFetched] = useState<{
    token: string;
    snapshot: ShareSnapshotPayload | null;
    notFound: boolean;
  } | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [copiedSpec, setCopiedSpec] = useState(false);

  // Enforce noindex + no-referrer on shared replay pages
  useEffect(() => {
    const ensureMeta = (name: string, content: string) => {
      let el = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null;
      const created = !el;
      const prev = el?.getAttribute('content') ?? null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('name', name);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
      return () => {
        if (!el) return;
        if (created) el.remove();
        else if (prev !== null) el.setAttribute('content', prev);
      };
    };

    const cleanupRobots = ensureMeta('robots', 'noindex');
    const cleanupReferrer = ensureMeta('referrer', 'no-referrer');
    return () => {
      cleanupRobots();
      cleanupReferrer();
    };
  }, []);

  useEffect(() => {
    if (snapshotOverride !== undefined) {
      return;
    }

    const controller = new AbortController();
    const base = apiBaseUrl?.trim().replace(/\/+$/, '') || '';
    const url = `${base}/api/share/${encodeURIComponent(token)}`;

    fetch(url, { signal: controller.signal, referrerPolicy: 'no-referrer' })
      .then(async (res) => {
        if (!res.ok) {
          setFetched({ token, snapshot: null, notFound: true });
          return;
        }
        const data = (await res.json()) as ShareSnapshotPayload;
        setFetched({ token, snapshot: data, notFound: false });
        setStepIndex(0);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetched({ token, snapshot: null, notFound: true });
        }
      });

    return () => controller.abort();
  }, [token, apiBaseUrl, snapshotOverride]);

  const loading = snapshotOverride === undefined && fetched?.token !== token;
  const snapshot =
    snapshotOverride !== undefined
      ? snapshotOverride
      : fetched?.token === token
        ? fetched.snapshot
        : null;
  const notFound =
    snapshotOverride !== undefined
      ? snapshotOverride === null
      : fetched?.token === token
        ? fetched.notFound
        : false;

  const activeStep = snapshot?.steps?.[stepIndex] ?? snapshot?.steps?.[0];

  const handleCopySpec = async () => {
    if (!snapshot?.script?.codeContent) return;
    try {
      await navigator.clipboard.writeText(snapshot.script.codeContent);
      setCopiedSpec(true);
      setTimeout(() => setCopiedSpec(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const handleDownloadSpec = () => {
    if (!snapshot?.script) return;
    const blob = new Blob([snapshot.script.codeContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = snapshot.script.fileName || 'shipgage-replay.spec.ts';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-forge-bg text-forge-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-[4px] focus:bg-forge-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>
      <header className="border-b border-forge-border bg-forge-surface px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[3px] border border-forge-accent/40 bg-forge-accent/15 font-mono text-xs font-bold text-forge-accent">
              {BRAND.name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-forge-ink">
                {BRAND.name} Shared Defect Replay
              </p>
              <p className="truncate text-[11px] text-forge-muted">
                Read-only scrubbed snapshot &middot; Secrets redacted
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="btn-press inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-forge-border bg-forge-elevated text-forge-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-6xl space-y-4 px-4 py-6 outline-none sm:px-6"
      >
        {loading && (
          <div role="status" className="panel-surface p-8 text-center text-xs text-forge-muted">
            Loading verified defect replay snapshot...
          </div>
        )}

        {!loading && (notFound || !snapshot) && (
          <div role="alert" className="panel-surface mx-auto max-w-lg space-y-3 p-6 text-center">
            <AlertTriangle
              className="mx-auto h-6 w-6 text-amber-700 dark:text-amber-300"
              aria-hidden="true"
            />
            <h1 className="text-base font-semibold text-forge-ink">Share link not found</h1>
            <p className="text-xs text-forge-muted">
              This replay link may have expired, been revoked, or the token is invalid.
            </p>
          </div>
        )}

        {!loading && snapshot && (
          <>
            {/* Defect Overview Header */}
            <section className="panel-surface space-y-2 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                    <ShieldAlert className="h-3 w-3" />
                    <span>{snapshot.type}</span>
                  </span>
                  <span className="rounded border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[11px] text-forge-muted">
                    {snapshot.severity}
                  </span>
                  <span className="rounded border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[11px] text-forge-muted">
                    {snapshot.routeKey}
                  </span>
                </div>
                <span className="tabular-metrics inline-flex items-center gap-1 text-[11px] text-forge-muted">
                  <Eye className="h-3.5 w-3.5" />
                  <span>{snapshot.viewCount} views</span>
                </span>
              </div>
              <h1 className="break-words text-base font-semibold text-forge-ink">
                {snapshot.errorMessage}
              </h1>
              <p className="break-all font-mono text-xs text-forge-muted">
                Locator: {snapshot.failingLocator}
              </p>
            </section>

            {/* Video + Heatmap / Screenshot Grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="panel-surface space-y-2 p-4">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-forge-muted">
                  <Film className="h-3.5 w-3.5 text-forge-accent" />
                  <span>Replay Recording</span>
                </h2>
                {toSafeMediaUrl(snapshot.videoUrl) ? (
                  <video
                    src={toSafeMediaUrl(snapshot.videoUrl)}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full rounded-[4px] border border-forge-border bg-black"
                  />
                ) : (
                  <div className="flex h-44 items-center justify-center rounded-[4px] border border-dashed border-forge-border bg-forge-bg text-xs text-forge-muted">
                    No WebM video attachment included in this snapshot.
                  </div>
                )}
              </section>

              <section className="panel-surface space-y-2 p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-forge-muted">
                  Visual Evidence &amp; Diff Heatmap
                </h2>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {toSafeMediaUrl(snapshot.heatmapUrl) ? (
                    <figure className="space-y-1">
                      <img
                        src={toSafeMediaUrl(snapshot.heatmapUrl)}
                        alt="Pixel mismatch heatmap"
                        width={1366}
                        height={900}
                        loading="lazy"
                        decoding="async"
                        className="h-44 w-full rounded-[4px] border border-forge-border object-contain bg-forge-bg"
                      />
                      <figcaption className="text-[11px] text-forge-muted">Diff heatmap</figcaption>
                    </figure>
                  ) : null}
                  {toSafeMediaUrl(snapshot.screenshotUrls?.[0]) ? (
                    <figure className="space-y-1">
                      <img
                        src={toSafeMediaUrl(snapshot.screenshotUrls?.[0])}
                        alt="Failing frame screenshot"
                        width={1366}
                        height={900}
                        loading="lazy"
                        decoding="async"
                        className="h-44 w-full rounded-[4px] border border-forge-border object-contain bg-forge-bg"
                      />
                      <figcaption className="text-[11px] text-forge-muted">
                        Captured viewport
                      </figcaption>
                    </figure>
                  ) : (
                    !toSafeMediaUrl(snapshot.heatmapUrl) && (
                      <div className="col-span-full flex h-44 items-center justify-center rounded-[4px] border border-dashed border-forge-border bg-forge-bg text-xs text-forge-muted">
                        No raster heatmap or screenshot preserved.
                      </div>
                    )
                  )}
                </div>
              </section>
            </div>

            {/* Read-only Step Scrubber + Root Cause */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section aria-label="Step Timeline Scrubber" className="panel-surface space-y-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-forge-muted">
                    Step Scrubber
                  </h2>
                  <span className="tabular-metrics font-mono text-[11px] text-forge-muted">
                    {snapshot.steps.length > 0
                      ? `Step ${stepIndex + 1} / ${snapshot.steps.length}`
                      : '0 steps'}
                  </span>
                </div>
                {snapshot.steps.length > 0 ? (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {snapshot.steps.map((s, idx) => (
                        <button
                          key={`${s.stepIndex}-${idx}`}
                          type="button"
                          onClick={() => setStepIndex(idx)}
                          aria-pressed={idx === stepIndex}
                          className={`tabular-metrics btn-press rounded border px-2 py-1 font-mono text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent ${
                            idx === stepIndex
                              ? 'border-forge-accent bg-forge-accent/15 text-forge-ink'
                              : 'border-forge-border bg-forge-bg text-forge-muted hover:text-forge-ink'
                          }`}
                        >
                          {idx + 1}. {s.actionType}
                        </button>
                      ))}
                    </div>
                    {activeStep && (
                      <div className="space-y-1.5 rounded-[4px] border border-forge-border bg-forge-bg p-3 text-xs">
                        <p className="font-medium text-forge-ink">
                          {activeStep.actionType.toUpperCase()}: {activeStep.targetLabel}
                        </p>
                        <p className="break-all font-mono text-[11px] text-forge-muted">
                          {activeStep.targetLocator}
                        </p>
                        <p className="text-[11px] text-forge-muted">
                          {activeStep.domSummaryAfter || activeStep.urlAfter}
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-forge-muted">No recorded reproduction steps.</p>
                )}
              </section>

              <section className="panel-surface space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-forge-muted">
                    Root Cause Analysis
                  </h2>
                  {snapshot.rootCause && (
                    <span className="tabular-metrics rounded-[3px] border border-emerald-700/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-800 dark:text-emerald-300">
                      {snapshot.rootCause.confidenceScore}% confidence
                    </span>
                  )}
                </div>
                {snapshot.rootCause ? (
                  <div className="space-y-2 text-xs">
                    <p className="font-semibold text-forge-ink">{snapshot.rootCause.category}</p>
                    <p className="text-forge-muted">{snapshot.rootCause.suspectedCause}</p>
                    <p className="rounded-[4px] border border-forge-border bg-forge-bg p-2.5 text-forge-ink">
                      {snapshot.rootCause.suggestedFix}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-forge-muted">No root-cause summary attached.</p>
                )}
              </section>
            </div>

            {/* Synthesized Playwright Spec */}
            {snapshot.script && (
              <section className="panel-surface space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-forge-ink">
                    <Code2 className="h-4 w-4 text-forge-accent" />
                    <span className="font-mono">{snapshot.script.fileName}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopySpec}
                      className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-bg px-3 text-xs font-medium text-forge-ink hover:border-forge-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
                    >
                      {copiedSpec ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedSpec ? 'Copied' : 'Copy .spec.ts'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadSpec}
                      className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3 text-xs font-semibold text-white hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download .spec.ts</span>
                    </button>
                  </div>
                </div>
                <pre className="max-h-64 overflow-x-auto rounded-[4px] border border-forge-border bg-forge-code-bg p-3 font-mono text-[11px] text-slate-100">
                  {snapshot.script.codeContent}
                </pre>
              </section>
            )}
          </>
        )}
      </main>

      <footer className="mt-8 border-t border-forge-border bg-forge-surface px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-forge-muted">
            Verified via {BRAND.name} 2/2 replay proof &middot; Zero synthetic telemetry
          </p>
          <AppLink
            to={
              snapshot?.defectIdHash
                ? `/signup?ref=share&d=${encodeURIComponent(snapshot.defectIdHash)}`
                : '/signup?ref=share'
            }
            className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
          >
            <span>Run {BRAND.name} on your app</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </AppLink>
        </div>
      </footer>
    </div>
  );
}
