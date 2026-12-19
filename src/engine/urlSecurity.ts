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
  /^::$/,
  /^::1$/,
  /^0:0:0:0:0:0:0:1?$/,
  /^::ffff:/i,
  /^0:0:0:0:0:ffff:/i,
  /^fe[89ab][0-9a-f]:/i,
  /^f[cd][0-9a-f]{2}:/i,
  /^0x[0-9a-f]+$/i,
  /^\d+$/,
];

function parseAlternativeIpv4(host: string): string | null {
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!part) return null;
    let val: number;
    if (/^0x[0-9a-f]+$/i.test(part)) {
      val = parseInt(part.slice(2), 16);
    } else if (/^0[0-7]+$/.test(part)) {
      val = parseInt(part, 8);
    } else if (/^\d+$/.test(part)) {
      val = parseInt(part, 10);
    } else {
      return null;
    }
    if (!Number.isFinite(val) || val < 0) return null;
    nums.push(val);
  }

  let addr: number;
  if (nums.length === 1) {
    if (nums[0] > 0xffffffff) return null;
    addr = nums[0] >>> 0;
  } else if (nums.length === 2) {
    if (nums[0] > 0xff || nums[1] > 0xffffff) return null;
    addr = ((nums[0] << 24) | nums[1]) >>> 0;
  } else if (nums.length === 3) {
    if (nums[0] > 0xff || nums[1] > 0xff || nums[2] > 0xffff) return null;
    addr = ((nums[0] << 24) | (nums[1] << 16) | nums[2]) >>> 0;
  } else {
    if (nums.some((n) => n > 0xff)) return null;
    addr = ((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0;
  }

  return `${(addr >>> 24) & 0xff}.${(addr >>> 16) & 0xff}.${(addr >>> 8) & 0xff}.${addr & 0xff}`;
}

/**
 * Checks whether a hostname or IP literal resolves structurally to a loopback, link-local,
 * carrier-grade NAT, metadata, ULA, IPv4-mapped IPv6, alternative IP encoding, or RFC1918
 * private network range to mitigate SSRF attacks.
 */
export function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!clean) return true;

  // Reject entire IPv4-mapped IPv6 prefix ::ffff:0:0/96
  if (/^(::ffff:|0:0:0:0:0:ffff:)/i.test(clean)) {
    return true;
  }

  // Reject decimal/octal/hex single-or-shorthand IP encodings (e.g. 2130706433, 0x7f.1, 0177.0.0.1)
  const altIpv4 = parseAlternativeIpv4(clean);
  if (altIpv4 !== null) {
    if (altIpv4 !== clean) {
      return true;
    }
  }

  if (PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(clean))) {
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

const SENSITIVE_QUERY_PARAM_RE = /(token|key|secret|session|auth|code|sig)/i;
const SENSITIVE_KEY_RE =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-qaforge-secret|password|pass|pwd|otp|totp|totp[_-]?seed|secret|token|access[_-]?token|refresh[_-]?token|session|session[_-]?id|credentials|storage[_-]?state|encrypted[_-]?storage[_-]?state|private[_-]?key|api[_-]?key|kms[_-]?wrapped[_-]?dek|worker[_-]?secret)$/i;

/**
 * Redacts sensitive query parameters matching /token|key|secret|session|auth|code|sig/i in a URL string.
 */
export function scrubUrlQueryParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (!u.search) return rawUrl;
    const parts: string[] = [];
    u.searchParams.forEach((value, key) => {
      if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
        parts.push(`${encodeURIComponent(key)}=[redacted]`);
      } else {
        parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
      }
    });
    u.search = '';
    const base = u.toString();
    const hashIdx = base.indexOf('#');
    if (hashIdx >= 0) {
      return `${base.slice(0, hashIdx)}?${parts.join('&')}${base.slice(hashIdx)}`;
    }
    return parts.length > 0 ? `${base}?${parts.join('&')}` : base;
  } catch {
    return rawUrl.replace(
      /([?&][^=]*(?:token|key|secret|session|auth|code|sig)[^=]*=)[^&#\s]*/gi,
      '$1[redacted]'
    );
  }
}

/**
 * Redacts bearer/basic tokens, header lines, and sensitive query params within free-form strings.
 */
export function scrubStringSecrets(input: string): string {
  if (!input) return input;
  let out = input
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi, '$1 [redacted]')
    .replace(
      /\b(Authorization|Proxy-Authorization|Cookie|Set-Cookie|X-API-Key|X-Auth-Token|X-QAForge-Secret)\s*:\s*[^\r\n;]+/gi,
      '$1: [redacted]'
    );
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => scrubUrlQueryParams(match));
  out = out.replace(
    /([?&][A-Za-z0-9_.-]*(?:token|key|secret|session|auth|code|sig)[A-Za-z0-9_.-]*=)[^&#\s"']+/gi,
    '$1[redacted]'
  );
  out = out.replace(
    /\b([A-Za-z0-9_.-]*(?:token|secret|password|pwd|otp|totp|api[_-]?key|session|auth)=)[^&#\s"']+/gi,
    '$1[redacted]'
  );
  return out;
}

/**
 * Deeply scrubs credentials, auth headers, cookies, Set-Cookie, bearer tokens, password/OTP
 * field values, and sensitive query parameters before persistence or logging.
 */
export function scrubSecrets<T>(value: T, depth = 0): T {
  if (depth > 16 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) {
      return scrubUrlQueryParams(scrubStringSecrets(value)) as unknown as T;
    }
    return scrubStringSecrets(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSecrets(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    const fieldHint = `${String(record.type ?? '')} ${String(record.name ?? '')} ${String(record.field ?? '')} ${String(record.label ?? '')} ${String(record.targetLabel ?? '')} ${String(record.targetLocator ?? '')}`;
    const isPasswordOrOtpField = /\b(password|passcode|otp|totp)\b/i.test(fieldHint);
    for (const [key, val] of Object.entries(record)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        next[key] = '[redacted]';
      } else if (
        isPasswordOrOtpField &&
        (key === 'value' || key === 'input' || key === 'inputValue' || key === 'text')
      ) {
        next[key] = '[redacted]';
      } else {
        next[key] = scrubSecrets(val, depth + 1);
      }
    }
    return next as T;
  }
  return value;
}
