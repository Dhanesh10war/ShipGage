import { useEffect, useRef, useState } from 'react';

const BAR_COUNT = 72;
const SELECTED_START = Math.floor(BAR_COUNT * 0.16);
const SELECTED_END = Math.floor(BAR_COUNT * 0.44);

/**
 * Full-width 72-bar spectrum visualization proving deterministic defect isolation:
 * background noise bars oscillate gently at 16% ink while bars 16%..44% lift clear inside
 * an indigo-stroked isolation marker box with a live Hz telemetry readout.
 */
export function SpectrumGateField() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hzReadout, setHzReadout] = useState('118.4');

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = Math.max(320, container.clientWidth || 1024);
    let height = Math.max(200, container.clientHeight || 260);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(320, container.clientWidth || 1024);
      height = Math.max(200, container.clientHeight || 260);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let isVisible = true;
    let rafId = 0;
    let lastReadoutMs = 0;
    const startMs = performance.now();

    const draw = (t: number) => {
      if (!ctx) return;
      const isDark = document.documentElement.classList.contains('dark');
      const baseBarFill = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(24, 23, 20, 0.16)';
      const indigoFill = '#6366F1';
      const markerStroke = '#6366F1';

      ctx.clearRect(0, 0, width, height);

      const padX = 20;
      const padBottom = 42;
      const padTop = 20;
      const usableW = Math.max(120, width - padX * 2);
      const usableH = Math.max(80, height - padTop - padBottom);
      const step = usableW / BAR_COUNT;
      const barW = Math.max(2, step * 0.62);
      const baselineY = height - padBottom;

      let markerMinY = baselineY;

      for (let i = 0; i < BAR_COUNT; i += 1) {
        const u = i / (BAR_COUNT - 1);
        const envelope = Math.sin(u * Math.PI);
        const osc =
          0.55 + 0.28 * Math.sin(u * 11.0 + t * 2.1) + 0.17 * Math.cos(u * 23.0 - t * 3.4);
        const inSelectedBand = i >= SELECTED_START && i <= SELECTED_END;

        // Lifted clear inside marker rectangle so isolated 2/2 trace band stands visually apart
        const ratio = inSelectedBand
          ? Math.min(0.96, Math.max(0.56, envelope * osc * 1.24 + 0.24))
          : Math.min(0.52, Math.max(0.08, envelope * osc * 0.62));

        const barH = ratio * usableH;
        const x = padX + i * step + (step - barW) * 0.5;
        const y = baselineY - barH;

        if (inSelectedBand && y < markerMinY) {
          markerMinY = y;
        }

        ctx.fillStyle = inSelectedBand ? indigoFill : baseBarFill;
        ctx.fillRect(x, y, barW, barH);
      }

      // Draw crisp 1px stroked marker rectangle cleanly wrapping the isolated contiguous band
      const boxX = padX + SELECTED_START * step - 3;
      const boxRight = padX + (SELECTED_END + 1) * step + 3;
      const boxY = Math.max(padTop - 4, markerMinY - 8);
      ctx.strokeStyle = markerStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(
        Math.round(boxX) + 0.5,
        Math.round(boxY) + 0.5,
        Math.round(boxRight - boxX),
        Math.round(baselineY - boxY)
      );
    };

    draw(1.2);
    if (reducedMotion) {
      const onResize = () => {
        resize();
        draw(1.2);
      };
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          isVisible = entries[0]?.isIntersecting ?? true;
        },
        { threshold: 0.05 }
      );
      io.observe(container);
    }

    const loop = (now: number) => {
      if (isVisible) {
        const elapsed = (now - startMs) / 1000;
        draw(elapsed);
        if (now - lastReadoutMs > 180) {
          lastReadoutMs = now;
          const hz = 114.0 + Math.sin(elapsed * 1.9) * 6.4 + Math.cos(elapsed * 3.1) * 2.1;
          setHzReadout(hz.toFixed(1));
        }
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    window.addEventListener('resize', resize);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      io?.disconnect();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative h-[clamp(200px,32vw,340px)] w-full overflow-hidden rounded-none border border-forge-border bg-forge-surface"
    >
      <canvas ref={canvasRef} aria-hidden="true" className="block h-full w-full" />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-4 border-t border-forge-border bg-forge-bg/85 px-4 py-2 font-mono text-[11px] font-light uppercase tracking-[0.1em]">
        <span className="truncate text-forge-muted">
          ISOLATED TRACE BAND 16%–44% · REPLAY CONFIRMED · NOISE SUPPRESSED
        </span>
        <span className="tabular-metrics shrink-0 text-[#6366F1]">{hzReadout} HZ · 2/2 LOCKED</span>
      </div>
    </div>
  );
}
