const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^0\.0\.0\.0$/,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
];

/**
 * Checks whether a hostname resolves structurally to a loopback, link-local,
 * or RFC1918 private network range to mitigate SSRF attacks.
 */
export function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  if (!clean) return true;
  return PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(clean));
}

/**
 * Validates outbound webhook URLs (Slack, Discord, CI callbacks) before proxying
 * server-side requests, blocking non-http(s) protocols, embedded credentials, and SSRF targets.
 */
export function validateExternalWebhookUrl(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {}
): { valid: true; url: URL } | { valid: false; reason: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { valid: false, reason: 'Webhook URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'Webhook URL is malformed.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Webhook URL must use https:// (or http://).' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Webhook URL must not contain embedded credentials.' };
  }

  if (!options.allowLocalhost && isPrivateOrLoopbackHostname(parsed.hostname)) {
    return {
      valid: false,
      reason: `Blocked SSRF target hostname: "${parsed.hostname}" is a private/loopback address.`,
    };
  }

  return { valid: true, url: parsed };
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
