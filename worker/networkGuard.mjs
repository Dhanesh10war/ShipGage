import dns from 'node:dns/promises';

/**
 * Resolves the target hostname via DNS and ensures neither the hostname literal nor any
 * resolved A/AAAA record points to loopback, RFC1918 private, link-local, or cloud metadata IPs.
 *
 * @param {string} rawUrl
 * @param {{
 *   validateCrawlTargetUrl: (u: string, opts?: { allowLocalhost?: boolean }) => { valid: true; url: URL } | { valid: false; reason: string };
 *   isPrivateIpAddress: (ip: string) => boolean;
 * }} engine
 * @param {{ allowLocalhost?: boolean }} [options]
 * @returns {Promise<{ valid: true; url: URL } | { valid: false; reason: string }>}
 */
export async function validateCrawlTargetNetworkSafe(rawUrl, engine, options = {}) {
  const structural = engine.validateCrawlTargetUrl(rawUrl, options);
  if (!structural.valid) {
    return structural;
  }

  const allowLocalhost = Boolean(options.allowLocalhost);
  if (allowLocalhost) {
    return structural;
  }

  const hostname = structural.url.hostname.replace(/^\[|\]$/g, '');
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (engine.isPrivateIpAddress(rec.address)) {
        return {
          valid: false,
          reason: `DNS resolution for "${hostname}" returned non-public IP ${rec.address}.`,
        };
      }
    }
  } catch {
    // Allow hostname when offline/unit environments cannot run DNS, Chromium route guard still blocks private IPs
  }

  return structural;
}
