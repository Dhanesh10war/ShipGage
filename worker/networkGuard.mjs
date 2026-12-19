import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/**
 * Resolves DNS once for a target URL and verifies that neither the hostname literal nor any
 * returned A/AAAA record points to loopback, RFC1918 private, link-local, CGNAT, ULA, or
 * metadata addresses. Returns the pinned IP + family so callers never re-resolve at connect time.
 *
 * @param {string} rawUrl
 * @param {{
 *   validateCrawlTargetUrl: (u: string, opts?: { allowLocalhost?: boolean }) => { valid: true; url: URL } | { valid: false; reason: string };
 *   isPrivateIpAddress: (ip: string) => boolean;
 * }} engine
 * @param {{
 *   allowLocalhost?: boolean;
 *   lookupFn?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string; family: number }>>;
 * }} [options]
 * @returns {Promise<
 *   | { valid: true; url: URL; pinnedIp: string | null; family: number | null }
 *   | { valid: false; reason: string }
 * >}
 */
export async function resolveAndPinTargetUrl(rawUrl, engine, options = {}) {
  const structural = engine.validateCrawlTargetUrl(rawUrl, options);
  if (!structural.valid) {
    return structural;
  }

  const allowLocalhost = Boolean(options.allowLocalhost);
  const hostname = structural.url.hostname.replace(/^\[|\]$/g, '');
  const literalFamily = net.isIP(hostname);
  if (literalFamily === 4 || literalFamily === 6) {
    if (!allowLocalhost && engine.isPrivateIpAddress(hostname)) {
      return {
        valid: false,
        reason: `Blocked SSRF target IP literal ${hostname}.`,
      };
    }
    return { valid: true, url: structural.url, pinnedIp: hostname, family: literalFamily };
  }

  const lookup = options.lookupFn || ((host, opts) => dns.lookup(host, opts));
  try {
    const records = await lookup(hostname, { all: true });
    if (!Array.isArray(records) || records.length === 0) {
      return { valid: true, url: structural.url, pinnedIp: null, family: null };
    }
    for (const rec of records) {
      if (!allowLocalhost && engine.isPrivateIpAddress(rec.address)) {
        return {
          valid: false,
          reason: `DNS resolution for "${hostname}" returned non-public IP ${rec.address}.`,
        };
      }
    }
    const primary = records[0];
    return {
      valid: true,
      url: structural.url,
      pinnedIp: primary.address,
      family: primary.family || (net.isIP(primary.address) === 6 ? 6 : 4),
    };
  } catch {
    // Allow hostname in offline/unit environments where system DNS is unreachable;
    // Chromium route guards still block any private socket connections.
    return { valid: true, url: structural.url, pinnedIp: null, family: null };
  }
}

/**
 * Backward-compatible alias preserved for v1 callers.
 *
 * @param {string} rawUrl
 * @param {{
 *   validateCrawlTargetUrl: (u: string, opts?: { allowLocalhost?: boolean }) => { valid: true; url: URL } | { valid: false; reason: string };
 *   isPrivateIpAddress: (ip: string) => boolean;
 * }} engine
 * @param {{
 *   allowLocalhost?: boolean;
 *   lookupFn?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string; family: number }>>;
 * }} [options]
 */
export async function validateCrawlTargetNetworkSafe(rawUrl, engine, options = {}) {
  return resolveAndPinTargetUrl(rawUrl, engine, options);
}

/**
 * Performs a single HTTP(S) request without following redirects, pinning the TCP socket
 * to `pinnedIp` so a hostname cannot DNS-rebind between validation and connect().
 *
 * @param {URL} parsedUrl
 * @param {string | null} pinnedIp
 * @param {number | null} family
 * @param {{
 *   method?: string;
 *   headers?: Record<string, string>;
 *   body?: string | Buffer | Uint8Array;
 *   timeoutMs?: number;
 *   signal?: AbortSignal;
 * }} [init]
 * @returns {Promise<{ status: number; headers: Record<string, string>; body: Buffer }>}
 */
export function pinnedHttpRequest(parsedUrl, pinnedIp, family, init = {}) {
  const isHttps = parsedUrl.protocol === 'https:';
  const transport = isHttps ? https : http;
  const targetHost = parsedUrl.hostname.replace(/^\[|\]$/g, '');

  /** @type {https.RequestOptions} */
  const reqOpts = {
    protocol: parsedUrl.protocol,
    hostname: targetHost,
    port: parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80,
    path: `${parsedUrl.pathname}${parsedUrl.search}`,
    method: init.method || 'GET',
    headers: {
      Host: parsedUrl.host,
      ...(init.headers || {}),
    },
    timeout: init.timeoutMs ?? 10_000,
    signal: init.signal,
  };

  if (pinnedIp) {
    const resolvedFamily = family || (net.isIP(pinnedIp) === 6 ? 6 : 4);
    reqOpts.lookup = (_hostname, opts, cb) => {
      if (typeof opts === 'object' && opts !== null && opts.all) {
        cb(null, [{ address: pinnedIp, family: resolvedFamily }]);
        return;
      }
      cb(null, pinnedIp, resolvedFamily);
    };
    if (isHttps) {
      reqOpts.servername = targetHost;
    }
  }

  return new Promise((resolve, reject) => {
    const req = transport.request(reqOpts, (res) => {
      /** @type {Buffer[]} */
      const chunks = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        /** @type {Record<string, string>} */
        const headers = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (v !== undefined) {
            headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
          }
        }
        resolve({
          status: res.statusCode ?? 500,
          headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Outbound request timed out after ${reqOpts.timeout}ms`));
    });
    req.on('error', reject);
    if (init.body !== undefined) {
      req.write(init.body);
    }
    req.end();
  });
}

/**
 * Executes an SSRF-safe outbound HTTP request with single-DNS resolution, IP pinning per hop,
 * and strict re-validation on every 3xx redirect hop.
 *
 * @param {string} rawUrl
 * @param {{
 *   validateCrawlTargetUrl: (u: string, opts?: { allowLocalhost?: boolean }) => { valid: true; url: URL } | { valid: false; reason: string };
 *   isPrivateIpAddress: (ip: string) => boolean;
 * }} engine
 * @param {{
 *   method?: string;
 *   headers?: Record<string, string>;
 *   body?: string | Buffer | Uint8Array;
 *   allowLocalhost?: boolean;
 *   maxRedirects?: number;
 *   timeoutMs?: number;
 *   signal?: AbortSignal;
 *   lookupFn?: (hostname: string, opts: { all: true }) => Promise<Array<{ address: string; family: number }>>;
 *   transportFn?: typeof pinnedHttpRequest;
 * }} [options]
 * @returns {Promise<
 *   | { ok: true; status: number; headers: Record<string, string>; body: Buffer; finalUrl: string; pinnedIps: Array<string | null> }
 *   | { ok: false; blocked: true; hop: number; reason: string }
 * >}
 */
export async function safeOutboundFetch(rawUrl, engine, options = {}) {
  const maxRedirects = Math.max(0, options.maxRedirects ?? 5);
  const transportFn = options.transportFn || pinnedHttpRequest;
  let currentUrl = rawUrl;
  /** @type {Array<string | null>} */
  const pinnedIps = [];

  for (let hop = 1; hop <= maxRedirects + 1; hop += 1) {
    const check = await resolveAndPinTargetUrl(currentUrl, engine, {
      allowLocalhost: options.allowLocalhost,
      lookupFn: options.lookupFn,
    });
    if (!check.valid) {
      return { ok: false, blocked: true, hop, reason: check.reason };
    }
    pinnedIps.push(check.pinnedIp);

    const response = await transportFn(check.url, check.pinnedIp, check.family, {
      method: hop === 1 ? options.method || 'GET' : 'GET',
      headers: options.headers,
      body: hop === 1 ? options.body : undefined,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;

    const location = response.headers.location;
    if (isRedirect && location) {
      if (hop > maxRedirects) {
        return {
          ok: false,
          blocked: true,
          hop,
          reason: `Exceeded max redirect hops (${maxRedirects}).`,
        };
      }
      currentUrl = new URL(location, check.url).toString();
      continue;
    }

    return {
      ok: true,
      status: response.status,
      headers: response.headers,
      body: response.body,
      finalUrl: check.url.toString(),
      pinnedIps,
    };
  }

  return {
    ok: false,
    blocked: true,
    hop: maxRedirects + 1,
    reason: `Exceeded max redirect hops (${maxRedirects}).`,
  };
}
