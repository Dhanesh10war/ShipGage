import { useEffect, useRef } from 'react';

interface EngineTileSpec {
  index: string;
  title: string;
  description: string;
  kind: 'waveform' | 'blocks' | 'lines' | 'ring';
}

const ENGINE_TILES: readonly EngineTileSpec[] = [
  {
    index: '01',
    title: 'ARIA Graph Traversal',
    description:
      'Maps live interactive roles across DOM trees and pierced shadow roots, avoiding brittle CSS selectors.',
    kind: 'waveform',
  },
  {
    index: '02',
    title: '2/2 Replay Quarantine',
    description:
      'Re-runs every candidate defect twice inside fresh isolated contexts to filter transient CI flakiness.',
    kind: 'blocks',
  },
  {
    index: '03',
    title: 'Multi-Vector Probes',
    description:
      'Captures runtime crashes, HTTP 5xx payloads, GraphQL errors inside 200 OK responses, and 390px overlaps.',
    kind: 'lines',
  },
  {
    index: '04',
    title: 'Spec & Patch Synthesis',
    description:
      'Outputs runnable ARIA-first .spec.ts files, JUnit XML suites, and bounded <= 40-line fix diffs.',
    kind: 'ring',
  },
];

function EngineTileCanvas({ kind }: { kind: EngineTileSpec['kind'] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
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

    let width = Math.max(160, canvas.clientWidth || 240);
    const height = 74;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = Math.max(160, canvas.clientWidth || 240);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let rafId = 0;
    let isVisible = true;
    const startMs = performance.now();

    const draw = (t: number) => {
      if (!ctx) return;
      const isDark = document.documentElement.classList.contains('dark');
      const baseStroke = isDark ? 'rgba(255, 255, 255, 0.72)' : 'rgba(24, 23, 20, 0.72)';
      const dimFill = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(24, 23, 20, 0.12)';
      const indigo = '#6366F1';

      ctx.clearRect(0, 0, width, height);

      if (kind === 'waveform') {
        ctx.beginPath();
        ctx.strokeStyle = baseStroke;
        ctx.lineWidth = 1.5;
        const steps = 68;
        for (let i = 0; i <= steps; i += 1) {
          const u = i / steps;
          const envelope = Math.sin(u * Math.PI);
          const y =
            height * 0.5 +
            Math.sin(u * 14 - t * 3.1) *
              envelope *
              (height * 0.34) *
              (0.65 + 0.35 * Math.cos(u * 5 + t * 1.4));
          const x = u * width;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        return;
      }

      if (kind === 'blocks') {
        const cols = 10;
        const rows = 2;
        const gap = 4;
        const blockW = Math.max(8, (width - (cols - 1) * gap) / cols);
        const blockH = 18;
        const topY = (height - (rows * blockH + gap)) / 2;
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            const phase = Math.sin(t * 2.4 + c * 0.65 + r * 2.1);
            const alpha = 0.14 + 0.62 * ((phase + 1) * 0.5);
            const isMatchedPair = c === 3 || c === 4;
            ctx.fillStyle = isMatchedPair
              ? `rgba(99, 102, 241, ${(0.45 + 0.55 * ((phase + 1) * 0.5)).toFixed(2)})`
              : isDark
                ? `rgba(255, 255, 255, ${alpha.toFixed(2)})`
                : `rgba(24, 23, 20, ${alpha.toFixed(2)})`;
            ctx.fillRect(c * (blockW + gap), topY + r * (blockH + gap), blockW, blockH);
          }
        }
        return;
      }

      if (kind === 'lines') {
        const lanes = [
          { y: 15, alpha: 0.24, freq: 6.2, speed: 1.4 },
          { y: 31, alpha: 0.44, freq: 8.5, speed: 2.1 },
          { y: 47, alpha: 0.68, freq: 10.4, speed: 2.9 },
          { y: 61, alpha: 0.96, freq: 13.0, speed: 3.6 },
        ];
        for (let idx = 0; idx < lanes.length; idx += 1) {
          const lane = lanes[idx];
          ctx.beginPath();
          ctx.strokeStyle =
            idx === 3
              ? indigo
              : isDark
                ? `rgba(255, 255, 255, ${lane.alpha})`
                : `rgba(24, 23, 20, ${lane.alpha})`;
          ctx.lineWidth = idx === 3 ? 1.5 : 1;
          for (let i = 0; i <= 48; i += 1) {
            const u = i / 48;
            const x = u * width;
            const y = lane.y + Math.sin(u * lane.freq - t * lane.speed) * 4.5;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        return;
      }

      // kind === 'ring': sweeping arc + static track + center dot
      const cx = width * 0.5;
      const cy = height * 0.5;
      const radius = 24;
      ctx.beginPath();
      ctx.strokeStyle = dimFill;
      ctx.lineWidth = 1.5;
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();

      const startAngle = t * 1.85;
      ctx.beginPath();
      ctx.strokeStyle = indigo;
      ctx.lineWidth = 2;
      ctx.arc(cx, cy, radius, startAngle, startAngle + Math.PI * 1.25);
      ctx.stroke();

      ctx.beginPath();
      ctx.fillStyle = baseStroke;
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    };

    draw(0.8);
    if (reducedMotion) {
      const onResize = () => {
        resize();
        draw(0.8);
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
      io.observe(canvas);
    }

    const loop = () => {
      if (isVisible) {
        draw((performance.now() - startMs) / 1000);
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
  }, [kind]);

  return <canvas ref={canvasRef} aria-hidden="true" className="h-[74px] w-full" />;
}

/**
 * Four-track engine grid separated by 1px gaps over a hairline fill, with live per-tile canvases
 * and strictly uniform 3-line top-aligned copy so titles lock across the horizontal axis.
 */
export function EngineTilesGrid() {
  return (
    <div className="grid grid-cols-1 gap-px border border-forge-border bg-forge-border min-[560px]:grid-cols-2 min-[1000px]:grid-cols-4">
      {ENGINE_TILES.map((tile) => (
        <article key={tile.index} className="flex flex-col justify-start bg-forge-bg p-6">
          <div className="mb-5 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <EngineTileCanvas kind={tile.kind} />
            </div>
            <span className="shrink-0 font-mono text-[11px] font-light tracking-[0.1em] text-forge-muted">
              {tile.index}
            </span>
          </div>

          <h3 className="text-[17px] font-normal tracking-[-0.015em] text-forge-ink">
            {tile.title}
          </h3>
          <p className="mt-2 line-clamp-3 text-[13.5px] font-light leading-[1.55] text-forge-muted">
            {tile.description}
          </p>
        </article>
      ))}
    </div>
  );
}
