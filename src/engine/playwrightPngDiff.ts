import zlib from 'node:zlib';
import type { VisualMaskRect } from '../types';
import { compareRgbaPixelBuffers } from './visualPixelDiff';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit RGB (colorType=2) or RGBA (colorType=6) PNG buffer into raw RGBA pixels.
 */
export function decodePngRgba(
  pngBuffer: Buffer
): { width: number; height: number; rgba: Uint8ClampedArray } | null {
  if (pngBuffer.length < 33 || !pngBuffer.subarray(0, 8).equals(PNG_SIG)) {
    return null;
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts: Buffer[] = [];

  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBuffer.length) break;
    const chunkData = pngBuffer.subarray(dataStart, dataEnd);

    if (type === 'IHDR' && length >= 13) {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
    } else if (type === 'IDAT') {
      idatParts.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    return null;
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  if (raw.length < height * (stride + 1)) {
    return null;
  }

  const scanlines = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const val = raw[rowIn + x];
      const left = x >= bpp ? scanlines[rowOut + x - bpp] : 0;
      const up = y > 0 ? scanlines[rowOut - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? scanlines[rowOut - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      scanlines[rowOut + x] = recon;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  if (bpp === 4) {
    rgba.set(scanlines);
  } else {
    for (let p = 0; p < width * height; p += 1) {
      rgba[p * 4] = scanlines[p * 3];
      rgba[p * 4 + 1] = scanlines[p * 3 + 1];
      rgba[p * 4 + 2] = scanlines[p * 3 + 2];
      rgba[p * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

/**
 * Encodes raw RGBA pixels into a standard PNG Buffer.
 */
export function encodePngRgba(width: number, height: number, rgba: Uint8ClampedArray): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    const start = y * stride;
    raw.set(rgba.subarray(start, start + stride), y * (stride + 1) + 1);
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Compares two base64 PNG data URLs in Node worker mode and produces mismatch percentage + heatmap PNG.
 */
export function diffPngDataUrls(
  beforeDataUrl: string,
  afterDataUrl: string,
  threshold = 32,
  options: { masks?: VisualMaskRect[] } = {}
): { mismatchPct: number; mismatchCount: number; heatmapDataUrl: string } | null {
  const bMatch = beforeDataUrl.match(/^data:image\/png;base64,(.+)$/);
  const aMatch = afterDataUrl.match(/^data:image\/png;base64,(.+)$/);
  if (!bMatch || !aMatch) return null;

  const beforeImg = decodePngRgba(Buffer.from(bMatch[1], 'base64'));
  const afterImg = decodePngRgba(Buffer.from(aMatch[1], 'base64'));
  if (!beforeImg || !afterImg) return null;
  if (beforeImg.width !== afterImg.width || beforeImg.height !== afterImg.height) {
    return null;
  }

  const res = compareRgbaPixelBuffers(
    beforeImg.rgba,
    afterImg.rgba,
    beforeImg.width,
    beforeImg.height,
    threshold,
    options.masks
  );
  const pngOut = encodePngRgba(beforeImg.width, beforeImg.height, res.heatmapRgba);
  return {
    mismatchPct: res.mismatchPct,
    mismatchCount: res.mismatchCount,
    heatmapDataUrl: `data:image/png;base64,${pngOut.toString('base64')}`,
  };
}
