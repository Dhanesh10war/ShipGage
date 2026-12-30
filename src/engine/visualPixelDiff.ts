import type { VisualMaskRect } from '../types';

export interface PixelDiffResult {
  mismatchCount: number;
  totalPixels: number;
  mismatchPct: number;
  heatmapRgba: Uint8ClampedArray;
}

function isPixelMasked(x: number, y: number, masks?: VisualMaskRect[]): boolean {
  if (!masks || masks.length === 0) return false;
  for (const m of masks) {
    if (x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height) {
      return true;
    }
  }
  return false;
}

/**
 * Computes per-pixel visual regression mismatch ratio and a high-contrast magenta heatmap RGBA overlay
 * comparing two equal-dimension RGBA image buffers (browser & Node compatible, zero dependencies).
 * Rectangles in `masks` are excluded prior to scoring so dynamic regions never trigger false diffs.
 */
export function compareRgbaPixelBuffers(
  beforeRgba: Uint8ClampedArray | Uint8Array,
  afterRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  threshold = 32,
  masks?: VisualMaskRect[]
): PixelDiffResult {
  const totalPixels = Math.max(1, width * height);
  const len = Math.min(beforeRgba.length, afterRgba.length, totalPixels * 4);
  const heatmapRgba = new Uint8ClampedArray(totalPixels * 4);
  const threshold3 = threshold * 3;
  const hasMasks = Boolean(masks && masks.length > 0 && width > 0);
  let mismatchCount = 0;
  let comparedPixels = 0;

  if (!hasMasks) {
    for (let i = 0; i < len; i += 4) {
      comparedPixels += 1;
      const sumDelta =
        Math.abs(beforeRgba[i] - afterRgba[i]) +
        Math.abs(beforeRgba[i + 1] - afterRgba[i + 1]) +
        Math.abs(beforeRgba[i + 2] - afterRgba[i + 2]);

      if (sumDelta > threshold3) {
        mismatchCount += 1;
        heatmapRgba[i] = 244;
        heatmapRgba[i + 1] = 63;
        heatmapRgba[i + 2] = 94;
        heatmapRgba[i + 3] = 235;
      } else {
        const luma = (afterRgba[i] * 77 + afterRgba[i + 1] * 150 + afterRgba[i + 2] * 29) >> 8;
        const dimmed = (luma * 97) >> 8;
        heatmapRgba[i] = dimmed;
        heatmapRgba[i + 1] = dimmed;
        heatmapRgba[i + 2] = dimmed;
        heatmapRgba[i + 3] = 255;
      }
    }
  } else {
    let px = 0;
    let py = 0;
    for (let i = 0; i < len; i += 4) {
      if (isPixelMasked(px, py, masks)) {
        const luma = (afterRgba[i] * 77 + afterRgba[i + 1] * 150 + afterRgba[i + 2] * 29) >> 8;
        const dimmed = (luma * 72) >> 8;
        heatmapRgba[i] = dimmed;
        heatmapRgba[i + 1] = dimmed;
        heatmapRgba[i + 2] = dimmed;
        heatmapRgba[i + 3] = 255;
      } else {
        comparedPixels += 1;
        const sumDelta =
          Math.abs(beforeRgba[i] - afterRgba[i]) +
          Math.abs(beforeRgba[i + 1] - afterRgba[i + 1]) +
          Math.abs(beforeRgba[i + 2] - afterRgba[i + 2]);

        if (sumDelta > threshold3) {
          mismatchCount += 1;
          heatmapRgba[i] = 244;
          heatmapRgba[i + 1] = 63;
          heatmapRgba[i + 2] = 94;
          heatmapRgba[i + 3] = 235;
        } else {
          const luma = (afterRgba[i] * 77 + afterRgba[i + 1] * 150 + afterRgba[i + 2] * 29) >> 8;
          const dimmed = (luma * 97) >> 8;
          heatmapRgba[i] = dimmed;
          heatmapRgba[i + 1] = dimmed;
          heatmapRgba[i + 2] = dimmed;
          heatmapRgba[i + 3] = 255;
        }
      }
      px += 1;
      if (px === width) {
        px = 0;
        py += 1;
      }
    }
  }

  const denominator = Math.max(1, comparedPixels);
  return {
    mismatchCount,
    totalPixels: denominator,
    mismatchPct: Number(((mismatchCount / denominator) * 100).toFixed(2)),
    heatmapRgba,
  };
}
