import { useEffect, useRef } from 'react';

export type ProbeMode = 'drift' | 'parallel' | 'gauge' | 'regression' | 'sandbox';

interface HeroVectorFieldProps {
  probeMode: ProbeMode;
  pointerRef: React.MutableRefObject<{ x: number; y: number; active: boolean }>;
}

interface ProbeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseX: number;
  baseY: number;
}

const PROBE_COUNT = 54;

function computeProbeTarget(
  index: number,
  total: number,
  width: number,
  height: number,
  mode: ProbeMode,
  baseX: number,
  baseY: number
): { tx: number; ty: number } {
  if (mode === 'parallel') {
    // Cluster into 3 synchronized horizontal execution lanes
    const lane = index % 3;
    const col = Math.floor(index / 3) / Math.max(1, Math.ceil(total / 3) - 1);
    return {
      tx: width * (0.08 + col * 0.84),
      ty: height * (0.28 + lane * 0.22),
    };
  }

  if (mode === 'regression') {
    // Snap into an ordered 9x6 verification matrix grid
    const cols = 9;
    const rows = Math.ceil(total / cols);
    const col = index % cols;
    const row = Math.floor(index / cols);
    return {
      tx: width * (0.1 + (col / Math.max(1, cols - 1)) * 0.8),
      ty: height * (0.16 + (row / Math.max(1, rows - 1)) * 0.68),
    };
  }

  if (mode === 'gauge') {
    // Align into a precision semicircular readiness arc + radial tick needles
    const cx = width * 0.56;
    const cy = height * 0.72;
    const isOuterArc = index < Math.floor(total * 0.72);
    if (isOuterArc) {
      const frac = index / Math.max(1, Math.floor(total * 0.72) - 1);
      const angle = Math.PI * (1 - frac);
      const r = Math.min(width * 0.34, height * 0.56);
      return {
        tx: cx + Math.cos(angle) * r,
        ty: cy - Math.sin(angle) * r,
      };
    }
    const innerIdx = index - Math.floor(total * 0.72);
    const innerFrac = innerIdx / Math.max(1, total - Math.floor(total * 0.72) - 1);
    const innerAngle = Math.PI * (1 - innerFrac);
    const innerR = Math.min(width * 0.22, height * 0.36);
    return {
      tx: cx + Math.cos(innerAngle) * innerR,
      ty: cy - Math.sin(innerAngle) * innerR,
    };
  }

  if (mode === 'sandbox') {
    // Form a clean containment perimeter around the isolated boundary
    const ratio = index / total;
    const left = width * 0.14;
    const right = width * 0.86;
    const top = height * 0.16;
    const bottom = height * 0.84;
    const w = right - left;
    const h = bottom - top;
    const perim = 2 * (w + h);
    let d = ratio * perim;
    if (d <= w) return { tx: left + d, ty: top };
    d -= w;
    if (d <= h) return { tx: right, ty: top + d };
    d -= h;
    if (d <= w) return { tx: right - d, ty: bottom };
    d -= w;
    return { tx: left, ty: bottom - d };
  }

  // Default ('drift'): distributed deterministic telemetry anchors
  return {
    tx: baseX * width,
    ty: baseY * height,
  };
}

/**
 * Lightweight Canvas telemetry vector field (`aria-hidden="true"`).
 * Smoothly transitions between drifting probe telemetry, Parallel Suites lanes,
 * Regression Guard grid, and Sandboxed Runners perimeter, with static fallback
 * when `prefers-reduced-motion: reduce` is active.
 */
export function HeroVectorField({ probeMode, pointerRef }: HeroVectorFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<ProbeMode>(probeMode);

  useEffect(() => {
    modeRef.current = probeMode;
  }, [probeMode]);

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

    let width = Math.max(320, canvas.clientWidth || 960);
    let height = Math.max(240, canvas.clientHeight || 420);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      if (!canvas) return;
      width = Math.max(320, canvas.clientWidth || 960);
      height = Math.max(240, canvas.clientHeight || 420);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    // Golden-ratio quasi-random base coordinates (deterministic, zero flicker)
    const particles: ProbeParticle[] = Array.from({ length: PROBE_COUNT }, (_, i) => {
      const bx = ((i * 0.61803398875) % 1) * 0.86 + 0.07;
      const by = (((i * 7) % PROBE_COUNT) / PROBE_COUNT) * 0.74 + 0.13;
      return {
        x: bx * width,
        y: by * height,
        vx: 0,
        vy: 0,
        baseX: bx,
        baseY: by,
      };
    });

    let tick = 0;

    const drawFrame = () => {
      if (!ctx) return;
      tick += 0.018;
      ctx.clearRect(0, 0, width, height);

      const isDark = document.documentElement.classList.contains('dark');
      const nodeColor = isDark ? 'rgba(96, 178, 232, 0.42)' : 'rgba(15, 76, 129, 0.20)';
      const lineColor = isDark ? 'rgba(96, 178, 232, 0.11)' : 'rgba(15, 76, 129, 0.055)';

      const ptr = pointerRef.current;
      const currentMode = modeRef.current;

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const base = computeProbeTarget(
          i,
          PROBE_COUNT,
          width,
          height,
          currentMode,
          p.baseX,
          p.baseY
        );
        const driftX = !reducedMotion && currentMode === 'drift' ? Math.sin(tick + i * 0.7) * 8 : 0;
        const driftY = !reducedMotion && currentMode === 'drift' ? Math.cos(tick + i * 0.5) * 6 : 0;
        const tx = base.tx + driftX;
        const ty = base.ty + driftY;

        if (!reducedMotion) {
          p.vx = (p.vx + (tx - p.x) * 0.055) * 0.78;
          p.vy = (p.vy + (ty - p.y) * 0.055) * 0.78;

          if (ptr.active) {
            const dx = p.x - ptr.x;
            const dy = p.y - ptr.y;
            const distSq = dx * dx + dy * dy;
            if (distSq > 1 && distSq < 18_000) {
              const force = (1 - distSq / 18_000) * 1.6;
              const dist = Math.sqrt(distSq);
              p.vx += (dx / dist) * force;
              p.vy += (dy / dist) * force;
            }
          }

          p.x += p.vx;
          p.y += p.vy;
        } else {
          p.x = tx;
          p.y = ty;
        }
      }

      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < particles.length; i += 1) {
        const a = particles[i];
        for (let j = i + 1; j < particles.length; j += 1) {
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          if (dx * dx + dy * dy < 11_500) {
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
          }
        }
      }
      ctx.stroke();

      ctx.fillStyle = nodeColor;
      for (let idx = 0; idx < particles.length; idx += 1) {
        const p = particles[idx];
        const rx = Math.round(p.x);
        const ry = Math.round(p.y);
        if (idx % 9 === 0) {
          ctx.fillRect(rx - 4, ry, 9, 1);
          ctx.fillRect(rx, ry - 4, 1, 9);
        } else {
          ctx.fillRect(rx - 1.5, ry - 1.5, 3, 3);
        }
      }
    };

    drawFrame();
    if (reducedMotion) {
      const onResizeStatic = () => {
        resize();
        drawFrame();
      };
      window.addEventListener('resize', onResizeStatic);
      return () => {
        window.removeEventListener('resize', onResizeStatic);
      };
    }

    let rafId = 0;
    const loop = () => {
      drawFrame();
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    window.addEventListener('resize', resize);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [pointerRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
    />
  );
}
