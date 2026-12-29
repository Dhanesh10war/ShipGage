import { useEffect, useRef } from 'react';

export type ProbeMode = 'drift' | 'parallel' | 'regression' | 'sandbox';

interface ShaderRibbonHeroProps {
  probeMode: ProbeMode;
  pointerRef: React.MutableRefObject<{ x: number; y: number; active: boolean }>;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform float u_spread;
uniform float u_freq;
uniform vec2 u_pointer;

float ribbonBand(float uvY, float uvX, float baseY, float ampA, float freqA, float phaseA, float ampB, float freqB, float speed) {
  float y = baseY
    + ampA * sin(uvX * freqA + u_time * speed + phaseA)
    + ampB * sin(uvX * freqB - u_time * (speed * 0.72) + phaseA * 1.4);
  float dist = abs(uvY - y);
  return smoothstep(0.068, 0.004, dist) + 0.35 * smoothstep(0.18, 0.01, dist);
}

void main() {
  float x = v_uv.x;
  float y = v_uv.y;

  float pShift = (u_pointer.x - 0.5) * 0.14;
  float r1 = ribbonBand(y, x, 0.56 + u_spread * 0.09, 0.065, 4.2 * u_freq, 0.4 + pShift, 0.028, 8.7 * u_freq, 0.52);
  float r2 = ribbonBand(y, x, 0.50, 0.075, 3.6 * u_freq, 2.3 - pShift, 0.032, 7.9 * u_freq, 0.41);
  float r3 = ribbonBand(y, x, 0.44 - u_spread * 0.09, 0.058, 5.1 * u_freq, 4.6 + pShift * 0.5, 0.024, 9.4 * u_freq, 0.63);

  vec3 colIndigo = vec3(0.388, 0.400, 0.945) * r1 * 0.92;
  vec3 colViolet = vec3(0.545, 0.361, 0.965) * r2 * 0.80;
  vec3 colCyan   = vec3(0.133, 0.827, 0.933) * r3 * 0.72;

  float dCenter = distance(vec2(x, y), vec2(0.54, 0.50));
  vec3 centerBloom = vec3(0.388, 0.400, 0.945) * exp(-dCenter * dCenter * 9.5) * 0.30;

  vec3 sum = colIndigo + colViolet + colCyan + centerBloom;
  float alpha = clamp((r1 + r2 + r3) * 0.42 + exp(-dCenter * dCenter * 9.5) * 0.24, 0.0, 0.96);

  gl_FragColor = vec4(clamp(sum, 0.0, 1.0), alpha);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Full-bleed WebGL fragment shader rendering 3 additively blended summed-sine light ribbons
 * (indigo #6366F1, violet, cyan) behind poster typography, with automatic Canvas-2D fallback.
 */
export function ShaderRibbonHero({ probeMode, pointerRef }: ShaderRibbonHeroProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef<ProbeMode>(probeMode);

  useEffect(() => {
    modeRef.current = probeMode;
  }, [probeMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = Math.max(320, canvas.clientWidth || 1280);
    let height = Math.max(320, canvas.clientHeight || 760);

    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
    } catch {
      gl = null;
    }

    const getModeParams = () => {
      const m = modeRef.current;
      if (m === 'parallel') return { spread: 1.35, freq: 0.92 };
      if (m === 'regression') return { spread: 0.62, freq: 1.18 };
      if (m === 'sandbox') return { spread: 1.05, freq: 0.78 };
      return { spread: 0.88, freq: 1.0 };
    };

    if (gl) {
      const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = vert && frag ? gl.createProgram() : null;
      if (prog && vert && frag) {
        gl.attachShader(prog, vert);
        gl.attachShader(prog, frag);
        gl.linkProgram(prog);
      }

      if (prog && gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
          gl.STATIC_DRAW
        );
        const posLoc = gl.getAttribLocation(prog, 'a_pos');
        const uTime = gl.getUniformLocation(prog, 'u_time');
        const uSpread = gl.getUniformLocation(prog, 'u_spread');
        const uFreq = gl.getUniformLocation(prog, 'u_freq');
        const uPointer = gl.getUniformLocation(prog, 'u_pointer');

        const resizeGl = () => {
          width = Math.max(320, canvas.clientWidth || 1280);
          height = Math.max(320, canvas.clientHeight || 760);
          canvas.width = Math.floor(width * dpr);
          canvas.height = Math.floor(height * dpr);
          gl?.viewport(0, 0, canvas.width, canvas.height);
        };
        resizeGl();

        const startMs = performance.now();
        let rafId = 0;

        const renderGl = () => {
          if (!gl) return;
          const t = reducedMotion ? 1.4 : (performance.now() - startMs) / 1000;
          const { spread, freq } = getModeParams();
          const ptr = pointerRef.current;
          const px = ptr.active ? Math.min(1, Math.max(0, ptr.x / Math.max(1, width))) : 0.5;
          const py = ptr.active ? Math.min(1, Math.max(0, ptr.y / Math.max(1, height))) : 0.5;

          gl.useProgram(prog);
          gl.enableVertexAttribArray(posLoc);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

          gl.uniform1f(uTime, t);
          gl.uniform1f(uSpread, spread);
          gl.uniform1f(uFreq, freq);
          gl.uniform2f(uPointer, px, py);

          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        };

        renderGl();
        if (reducedMotion) {
          const onResizeStatic = () => {
            resizeGl();
            renderGl();
          };
          window.addEventListener('resize', onResizeStatic);
          return () => window.removeEventListener('resize', onResizeStatic);
        }

        const loop = () => {
          renderGl();
          rafId = window.requestAnimationFrame(loop);
        };
        rafId = window.requestAnimationFrame(loop);
        window.addEventListener('resize', resizeGl);
        return () => {
          window.cancelAnimationFrame(rafId);
          window.removeEventListener('resize', resizeGl);
        };
      }
    }

    // Canvas-2D Fallback drawing the exact 3 additive sine ribbons as thick round-capped strokes
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const resize2d = () => {
      width = Math.max(320, canvas.clientWidth || 1280);
      height = Math.max(320, canvas.clientHeight || 760);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize2d();

    const startMs = performance.now();
    let rafId = 0;

    const draw2d = () => {
      if (!ctx) return;
      const t = reducedMotion ? 1.4 : (performance.now() - startMs) / 1000;
      const { spread, freq } = getModeParams();
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const ribbons = [
        {
          color: 'rgba(99, 102, 241, 0.42)',
          width: 34,
          base: 0.44 - spread * 0.08,
          phase: 0.4,
          speed: 0.52,
        },
        {
          color: 'rgba(139, 92, 246, 0.36)',
          width: 38,
          base: 0.5,
          phase: 2.3,
          speed: 0.41,
        },
        {
          color: 'rgba(34, 211, 238, 0.32)',
          width: 30,
          base: 0.56 + spread * 0.08,
          phase: 4.6,
          speed: 0.63,
        },
      ];

      for (const rb of ribbons) {
        ctx.beginPath();
        ctx.strokeStyle = rb.color;
        ctx.lineWidth = rb.width;
        const steps = 64;
        for (let i = 0; i <= steps; i += 1) {
          const u = i / steps;
          const x = u * width;
          const y =
            height *
            (rb.base +
              0.065 * Math.sin(u * 4.2 * freq + t * rb.speed + rb.phase) +
              0.028 * Math.sin(u * 8.6 * freq - t * rb.speed * 0.72 + rb.phase * 1.4));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    };

    draw2d();
    if (reducedMotion) {
      window.addEventListener('resize', resize2d);
      return () => window.removeEventListener('resize', resize2d);
    }

    const loop2d = () => {
      draw2d();
      rafId = window.requestAnimationFrame(loop2d);
    };
    rafId = window.requestAnimationFrame(loop2d);
    window.addEventListener('resize', resize2d);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize2d);
    };
  }, [pointerRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
