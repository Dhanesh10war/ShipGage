import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { BandHeader } from '../components/marketing/BandHeader';
import { EngineTilesGrid } from '../components/marketing/EngineTilesGrid';
import { FaqBand } from '../components/marketing/FaqBand';
import { HeroQuickstartBar } from '../components/marketing/HeroQuickstartBar';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { MissionControlPreview } from '../components/marketing/MissionControlPreview';
import { ShaderRibbonHero, type ProbeMode } from '../components/marketing/ShaderRibbonHero';
import { SpectrumGateField } from '../components/marketing/SpectrumGateField';
import { StatsBand } from '../components/marketing/StatsBand';
import { TrustBoundaryDiagram } from '../components/marketing/TrustBoundaryDiagram';
import { WorkflowComparisonTimeline } from '../components/marketing/WorkflowComparisonTimeline';
import { BRAND } from '../config/brand';
import { useScrollReveal } from '../hooks/useScrollReveal';

interface HomePageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const PROBE_PILLS: ReadonlyArray<{ id: ProbeMode; label: string; hint: string }> = [
  { id: 'parallel', label: 'Parallel Suites', hint: 'Synchronized lanes' },
  { id: 'regression', label: 'Regression Guard', hint: 'Tightened harmonics' },
  { id: 'sandbox', label: 'Sandboxed Runners', hint: 'Wide isolation' },
];

const HERO_HEADLINE = 'verify twice.';

function RevealBand({ children, className = '' }: { children: ReactNode; className?: string }) {
  const { ref, visible } = useScrollReveal<HTMLElement>();
  return (
    <section
      ref={ref}
      data-visible={visible ? 'true' : 'false'}
      className={`reveal-block ${className}`}
    >
      {children}
    </section>
  );
}

export function HomePage({ theme, onToggleTheme }: HomePageProps) {
  const [probeMode, setProbeMode] = useState<ProbeMode>('drift');
  const [introPhase, setIntroPhase] = useState<'enter' | 'visible' | 'exit' | 'cleared'>(() => {
    if (typeof window === 'undefined') return 'cleared';
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isJsdom =
      typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('jsdom');
    return reduced || isJsdom ? 'cleared' : 'enter';
  });
  const glyphsRevealed = introPhase === 'cleared';

  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isJsdom =
      typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('jsdom');
    if (reduced || isJsdom) {
      return;
    }

    const tFadeIn = window.setTimeout(() => setIntroPhase('visible'), 220);
    const tLiftOut = window.setTimeout(() => setIntroPhase('exit'), 1500);
    const tClear = window.setTimeout(() => setIntroPhase('cleared'), 2050);

    return () => {
      window.clearTimeout(tFadeIn);
      window.clearTimeout(tLiftOut);
      window.clearTimeout(tClear);
    };
  }, []);

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    pointerRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      active: true,
    };
  };

  const handleHeroPointerLeave = () => {
    pointerRef.current.active = false;
  };

  const heroChars = HERO_HEADLINE.split('');

  return (
    <MarketingLayout currentPath="/" theme={theme} onToggleTheme={onToggleTheme}>
      {/* Intro Word Stage (non-blocking pointer-events-none, disabled under prefers-reduced-motion) */}
      <div
        aria-hidden="true"
        className="intro-stage-overlay pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-forge-bg transition-opacity duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{
          opacity: introPhase === 'cleared' ? 0 : 1,
          visibility: introPhase === 'cleared' ? 'hidden' : 'visible',
        }}
      >
        <span
          className="font-display text-[clamp(2.2rem,7vw,5rem)] font-light lowercase tracking-[-0.05em] text-forge-ink transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{
            opacity: introPhase === 'visible' ? 1 : 0,
            transform:
              introPhase === 'enter'
                ? 'translateY(14px)'
                : introPhase === 'exit' || introPhase === 'cleared'
                  ? 'translateY(-14px)'
                  : 'translateY(0)',
          }}
        >
          ship<span className="text-[#6366F1]">gage</span>
        </span>
      </div>

      {/* Full-Viewport WebGL Additive Ribbon Hero */}
      <section
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
        className="relative flex min-h-[calc(100svh-56px)] flex-col justify-end overflow-hidden border-b border-forge-border bg-forge-bg"
      >
        <ShaderRibbonHero probeMode={probeMode} pointerRef={pointerRef} />

        {/* Downward Gradient Veil + Radial Vignette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              theme === 'dark'
                ? 'radial-gradient(ellipse at center, transparent 35%, rgba(10,10,10,0.68) 100%), linear-gradient(to bottom, transparent 20%, rgba(10,10,10,0.94) 100%)'
                : 'linear-gradient(to bottom, transparent 25%, rgba(243,240,234,0.92) 100%)',
          }}
        />

        <div className="relative z-10 mx-auto w-full max-w-[1152px] px-[clamp(20px,5vw,64px)] pb-10 pt-16">
          {/* Hairline-ruled mono metadata row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border pb-3 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink/75">
            <span>AUTONOMOUS BROWSER QA · REPLAY 2/2 · EXPORT .SPEC.TS</span>
            <span>NODE 20+ · ZERO-FLAKE CI GATE</span>
          </div>

          {/* Poster-Scale Per-Glyph Staggered Display Headline */}
          <h1
            aria-label={HERO_HEADLINE}
            className="mt-7 font-display text-[clamp(4.2rem,14vw,11.8rem)] font-light leading-[0.84] tracking-[-0.05em] text-forge-ink"
          >
            {heroChars.map((ch, i) => (
              <span
                key={`${i}-${ch}`}
                aria-hidden="true"
                data-revealed={glyphsRevealed ? 'true' : 'false'}
                className="hero-glyph"
                style={{ transitionDelay: `${i * 42}ms` }}
              >
                {ch === ' ' ? '\u00A0' : ch}
              </span>
            ))}
          </h1>

          {/* Hero Bottom Split: 38ch Paragraph + CTAs Left | CLI Quickstart + Ribbon Mode Right */}
          <div className="mt-10 grid grid-cols-1 items-end gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="min-w-0 lg:col-span-6">
              <p className="max-w-[38ch] text-[16px] font-light leading-[1.6] text-forge-secondary sm:text-[17px]">
                Catch real staging bugs before merge. Explore via ARIA trees, prove defects 2/2
                across isolated contexts, and export verified{' '}
                <code className="font-mono">.spec.ts</code> tests.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <AppLink
                  to="/dashboard"
                  className="btn-press inline-flex h-11 items-center gap-2 rounded-none bg-forge-accent px-6 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-white hover:brightness-110 active:bg-[#4338CA]"
                >
                  <span>Start Free Sandbox</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </AppLink>
                <AppLink
                  to="/docs"
                  className="btn-press inline-flex h-11 items-center gap-2 rounded-none border border-forge-border bg-forge-surface px-5 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink hover:border-forge-accent"
                >
                  <span>Read Docs</span>
                </AppLink>
              </div>
            </div>

            <div className="min-w-0 space-y-3 lg:col-span-6">
              <HeroQuickstartBar />
              <div
                className="grid grid-cols-1 gap-px border border-forge-border bg-forge-border sm:grid-cols-3"
                role="group"
                aria-label="Inspect autonomous probe modes"
              >
                {PROBE_PILLS.map((pill) => {
                  const active = probeMode === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      aria-pressed={active}
                      onMouseEnter={() => setProbeMode(pill.id)}
                      onMouseLeave={() => setProbeMode('drift')}
                      onFocus={() => setProbeMode(pill.id)}
                      onBlur={() => setProbeMode('drift')}
                      onClick={() => setProbeMode((prev) => (prev === pill.id ? 'drift' : pill.id))}
                      className={`px-3 py-2 text-left transition-colors ${
                        active
                          ? 'bg-forge-elevated text-forge-ink'
                          : 'bg-forge-bg text-forge-muted hover:bg-forge-surface hover:text-forge-ink'
                      }`}
                    >
                      <span className="block font-mono text-[11px] font-light uppercase tracking-[0.08em] text-forge-ink">
                        {pill.label}
                      </span>
                      <span className="mt-0.5 block font-mono text-[10px] font-light text-forge-muted">
                        {pill.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 01: Four-Track Engine Grid with Per-Tile Live 2D Canvases */}
      <RevealBand className="border-b border-forge-border bg-forge-bg py-24">
        <div className="mx-auto max-w-[1152px] space-y-12 px-[clamp(20px,5vw,64px)]">
          <BandHeader
            eyebrow="01 · ENGINE"
            headline="Four stages from live DOM to verified code."
            lede="Every traversal maps semantic roles rather than brittle selectors, isolates candidate defects across twin Chromium contexts, and outputs standalone Playwright tests."
          />
          <EngineTilesGrid />
        </div>
      </RevealBand>

      {/* Band 02: Full-Width Spectrum Field + Interactive 3-Pane Console */}
      <RevealBand className="border-b border-forge-border bg-forge-surface py-24">
        <div className="mx-auto max-w-[1152px] space-y-12 px-[clamp(20px,5vw,64px)]">
          <BandHeader
            eyebrow="02 · ISOLATION"
            headline="Isolate one true failure. Leave ambient noise behind."
            lede="Single-run timeouts stay quarantined below threshold. Only contiguous defect signatures reproduced identically twice escalate into blocking PR checks and diffs."
          />

          <SpectrumGateField />

          <div className="space-y-4 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted">
              <span>LIVE WORKSPACE CONSOLE · OPERATE SCENARIOS &amp; DIFFS</span>
              <span>CLICK ANY SUITE TAB TO INSPECT TRACE + DIFF</span>
            </div>
            <MissionControlPreview />
          </div>

          <WorkflowComparisonTimeline />
        </div>
      </RevealBand>

      {/* Band 03: Telemetry Stat Row & Trust Boundaries */}
      <RevealBand className="border-b border-forge-border bg-forge-bg py-24">
        <div className="mx-auto max-w-[1152px] space-y-14 px-[clamp(20px,5vw,64px)]">
          <BandHeader
            eyebrow="03 · TELEMETRY"
            headline="Deterministic verification measured before shipping."
            lede="Every audit enforces hard containment rules: SSRF IP pinning, AES-GCM-256 cookie vaulting, mobile collision geometry checks, and bounded regression exports."
          />

          <StatsBand />
          <TrustBoundaryDiagram />
        </div>
      </RevealBand>

      {/* Band 04: Borderless Details/Summary FAQ */}
      <RevealBand className="border-b border-forge-border bg-forge-surface py-24">
        <div className="mx-auto max-w-[1152px] space-y-12 px-[clamp(20px,5vw,64px)]">
          <BandHeader
            eyebrow="04 · FAQ"
            headline="Straightforward engineering answers."
            lede={`Clear operational guarantees on 2/2 determinism, secret redaction, private-VPC execution, and standalone Playwright test custody in ${BRAND.name}.`}
          />
          <FaqBand />
        </div>
      </RevealBand>

      {/* Centered Close Statement */}
      <RevealBand className="bg-forge-bg py-28">
        <div className="mx-auto flex max-w-[1152px] flex-col items-center px-[clamp(20px,5vw,64px)] text-center">
          <h2 className="max-w-[16ch] font-display text-[clamp(2.4rem,7vw,5.4rem)] font-light leading-[0.94] tracking-[-0.045em] text-forge-ink">
            Ship every release with proof.
          </h2>
          <p className="mt-5 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted">
            STARTER SANDBOX $0/MO · 150 RUNS · NO CARD REQUIRED
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-11 items-center gap-2 rounded-none bg-forge-accent px-6 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-white hover:brightness-110 active:bg-[#4338CA]"
            >
              <span>Start Free Sandbox</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </AppLink>
            <AppLink
              to="/pricing"
              className="btn-press inline-flex h-11 items-center rounded-none border border-forge-border bg-forge-surface px-6 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink hover:border-forge-accent"
            >
              View Pricing
            </AppLink>
          </div>
        </div>
      </RevealBand>
    </MarketingLayout>
  );
}
