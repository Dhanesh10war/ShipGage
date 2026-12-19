/**
 * URL scheme sanitization helpers preventing `javascript:`, `vbscript:`, `data:text/html`,
 * and SVG `data:` XSS sinks when rendering user- or worker-supplied href/src attributes.
 */

const SAFE_DATA_MEDIA_RE =
  /^data:(?:image\/(?:png|jpeg|jpg|webp|gif)|video\/webm);base64,[A-Za-z0-9+/=]+$/i;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates navigational href URLs (`http:`, `https:`, or relative `/` paths).
 * Rejects protocol-relative `//` URLs, `javascript:`, `vbscript:`, and `data:` URIs.
 */
export function toSafeHttpUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//') || hasControlChars(trimmed)) return undefined;

  if (trimmed.startsWith('/')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Validates image/video/download media sources (`https:`, `http:`, `blob:`, relative `/`,
 * or safe base64 raster/webm data URIs). Explicitly blocks `data:image/svg+xml` and `data:text/html`.
 */
export function toSafeMediaUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return undefined;

  if (trimmed.startsWith('data:')) {
    return SAFE_DATA_MEDIA_RE.test(trimmed) ? trimmed : undefined;
  }

  if (trimmed.startsWith('blob:')) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'blob:' ? trimmed : undefined;
    } catch {
      return undefined;
    }
  }

  return toSafeHttpUrl(trimmed);
}
