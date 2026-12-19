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
  let mismatchCount = 0;
  let comparedPixels = 0;

  for (let i = 0; i < len; i += 4) {
    const pxIndex = i / 4;
    const py = Math.floor(pxIndex / width);
    const px = pxIndex % width;

    if (isPixelMasked(px, py, masks)) {
      const luma = Math.round(
        afterRgba[i] * 0.3 + afterRgba[i + 1] * 0.59 + afterRgba[i + 2] * 0.11
      );
      const dimmed = Math.round(luma * 0.28);
      heatmapRgba[i] = dimmed;
      heatmapRgba[i + 1] = dimmed;
      heatmapRgba[i + 2] = dimmed;
      heatmapRgba[i + 3] = 255;
      continue;
    }

    comparedPixels += 1;
    const dr = Math.abs(beforeRgba[i] - afterRgba[i]);
    const dg = Math.abs(beforeRgba[i + 1] - afterRgba[i + 1]);
    const db = Math.abs(beforeRgba[i + 2] - afterRgba[i + 2]);
    const delta = (dr + dg + db) / 3;

    if (delta > threshold) {
      mismatchCount += 1;
      // Vivid rose/magenta diff pixel
      heatmapRgba[i] = 244;
      heatmapRgba[i + 1] = 63;
      heatmapRgba[i + 2] = 94;
      heatmapRgba[i + 3] = 235;
    } else {
      // Dimmed grayscale context so changed pixels pop clearly
      const luma = Math.round(
        afterRgba[i] * 0.3 + afterRgba[i + 1] * 0.59 + afterRgba[i + 2] * 0.11
      );
      const dimmed = Math.round(luma * 0.38);
      heatmapRgba[i] = dimmed;
      heatmapRgba[i + 1] = dimmed;
      heatmapRgba[i + 2] = dimmed;
      heatmapRgba[i + 3] = 255;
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
