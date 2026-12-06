const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /\.arpa$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^0\.0\.0\.0$/,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
  /^\[?::\]?$/,
  /^\[?::1\]?$/,
  /^\[?::ffff:(?:127|10|0|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[0-1]))/i,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
  /^0x[0-9a-f]+$/i,
  /^\d+$/,
];

/**
 * Checks whether a hostname or IP literal resolves structurally to a loopback, link-local,
 * carrier-grade NAT, metadata, or RFC1918 private network range to mitigate SSRF attacks.
 */
export function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!clean) return true;

  // Normalize URL-canonicalized IPv4-mapped IPv6 literals like "::ffff:7f00:1" back to IPv4
  const mappedHex = clean.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrLoopbackHostname(ipv4);
  }

  if (PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(clean))) {
    return true;
  }
  // Catch octal/hex dotted IPv4 forms like 0177.0.0.1
  if (/^0[0-7]+\./.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Matches only explicit developer loopback hostnames (never cloud metadata or RFC1918 subnets).
 */
export function isExplicitLoopbackHostname(hostname: string): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean.endsWith('.localhost')
  );
}

/**
 * Checks whether a resolved IPv4/IPv6 address belongs to a non-public network range.
 */
export function isPrivateIpAddress(ip: string): boolean {
  return isPrivateOrLoopbackHostname(ip);
}

function validateHttpTargetUrl(
  rawUrl: string,
  label: string,
  options: { allowLocalhost?: boolean } = {}
): { valid: true; url: URL } | { valid: false; reason: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { valid: false, reason: `${label} is empty.` };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: `${label} is malformed.` };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: `${label} must use https:// (or http://).` };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: `${label} must not contain embedded credentials.` };
  }

  if (isPrivateOrLoopbackHostname(parsed.hostname)) {
    if (options.allowLocalhost && isExplicitLoopbackHostname(parsed.hostname)) {
      return { valid: true, url: parsed };
    }
    return {
      valid: false,
      reason: `Blocked SSRF target hostname: "${parsed.hostname}" is a private/metadata address.`,
    };
  }

  return { valid: true, url: parsed };
}

/**
 * Validates outbound webhook URLs (Slack, Discord, CI callbacks) before proxying
 * server-side requests, blocking non-http(s) protocols, embedded credentials, and SSRF targets.
 */
export function validateExternalWebhookUrl(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {}
): { valid: true; url: URL } | { valid: false; reason: string } {
  return validateHttpTargetUrl(rawUrl, 'Webhook URL', options);
}

/**
 * Validates crawl target URLs before launching headless Chromium or Playwright replay checks.
 */
export function validateCrawlTargetUrl(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {}
): { valid: true; url: URL } | { valid: false; reason: string } {
  return validateHttpTargetUrl(rawUrl, 'Target URL', options);
}

/**
 * Strips control characters, newlines, and prompt-injection delimiters from
 * target-controlled strings before passing them to LLM prompts.
 */
export function sanitizeTextForLlm(input: string, maxLength = 200): string {
  let noControls = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    noControls += code < 32 || code === 127 ? ' ' : input[i];
  }
  const cleaned = noControls.replace(/[`<>]/g, '').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, maxLength);
}
