import type {
  EncryptedStoragePayload,
  StorageState,
  StorageStateCookie,
  StorageStateOrigin,
} from '../types';

export interface ParsedStorageStateResult {
  valid: boolean;
  storageState: StorageState;
  cookieCount: number;
  localStorageKeyCount: number;
  error?: string;
}

function normalizeCookie(raw: Record<string, unknown>, defaultDomain: string): StorageStateCookie {
  const sameSiteRaw = String(raw.sameSite ?? 'Lax');
  const sameSite: 'Strict' | 'Lax' | 'None' =
    sameSiteRaw === 'Strict' || sameSiteRaw === 'None' ? sameSiteRaw : 'Lax';

  return {
    name: String(raw.name ?? '').trim(),
    value: String(raw.value ?? ''),
    domain: String(raw.domain ?? defaultDomain).trim() || defaultDomain,
    path: String(raw.path ?? '/').trim() || '/',
    expires: typeof raw.expires === 'number' ? raw.expires : -1,
    httpOnly: Boolean(raw.httpOnly ?? false),
    secure: Boolean(raw.secure ?? false),
    sameSite,
  };
}

function normalizeOrigin(raw: Record<string, unknown>, defaultOrigin: string): StorageStateOrigin {
  const origin = String(raw.origin ?? defaultOrigin).trim() || defaultOrigin;
  const entries: Array<{ name: string; value: string }> = [];

  if (Array.isArray(raw.localStorage)) {
    for (const item of raw.localStorage) {
      if (item && typeof item === 'object' && 'name' in item) {
        const rec = item as Record<string, unknown>;
        entries.push({
          name: String(rec.name),
          value: String(rec.value ?? ''),
        });
      }
    }
  } else if (raw.localStorage && typeof raw.localStorage === 'object') {
    for (const [k, v] of Object.entries(raw.localStorage as Record<string, unknown>)) {
      entries.push({ name: k, value: String(v ?? '') });
    }
  }

  return { origin, localStorage: entries };
}

/**
 * Parses and normalizes JSON session cookies / localStorage state into a
 * Playwright-compatible StorageState object for OAuth/MFA bypass.
 */
export function parseStorageState(rawJson: string, baseUrl: string): ParsedStorageStateResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {
      valid: true,
      storageState: { cookies: [], origins: [] },
      cookieCount: 0,
      localStorageKeyCount: 0,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    parsedUrl = new URL('https://localhost');
  }
  const defaultDomain = parsedUrl.hostname || 'localhost';
  const defaultOrigin = parsedUrl.origin;

  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch (err) {
    return {
      valid: false,
      storageState: { cookies: [], origins: [] },
      cookieCount: 0,
      localStorageKeyCount: 0,
      error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const cookies: StorageStateCookie[] = [];
  const origins: StorageStateOrigin[] = [];

  if (Array.isArray(json)) {
    for (const item of json) {
      if (item && typeof item === 'object' && 'name' in item) {
        const cookie = normalizeCookie(item as Record<string, unknown>, defaultDomain);
        if (cookie.name) cookies.push(cookie);
      }
    }
  } else if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;

    if (Array.isArray(obj.cookies)) {
      for (const item of obj.cookies) {
        if (item && typeof item === 'object' && 'name' in item) {
          const cookie = normalizeCookie(item as Record<string, unknown>, defaultDomain);
          if (cookie.name) cookies.push(cookie);
        }
      }
    }

    if (Array.isArray(obj.origins)) {
      for (const item of obj.origins) {
        if (item && typeof item === 'object') {
          origins.push(normalizeOrigin(item as Record<string, unknown>, defaultOrigin));
        }
      }
    }

    // Support shorthand { token: "...", localStorage: { ... } }
    if (typeof obj.token === 'string' && obj.token.trim()) {
      cookies.push({
        name: 'qaforge_session_token',
        value: obj.token.trim(),
        domain: defaultDomain,
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: parsedUrl.protocol === 'https:',
        sameSite: 'Lax',
      });
    }

    if (obj.localStorage && typeof obj.localStorage === 'object' && !Array.isArray(obj.origins)) {
      origins.push(
        normalizeOrigin({ origin: defaultOrigin, localStorage: obj.localStorage }, defaultOrigin)
      );
    }
  } else {
    return {
      valid: false,
      storageState: { cookies: [], origins: [] },
      cookieCount: 0,
      localStorageKeyCount: 0,
      error: 'Storage state must be a JSON object or cookie array.',
    };
  }

  const localStorageKeyCount = origins.reduce((acc, origin) => acc + origin.localStorage.length, 0);

  return {
    valid: true,
    storageState: { cookies, origins },
    cookieCount: cookies.length,
    localStorageKeyCount,
  };
}

/**
 * Generates an inline JS bootstrap snippet to inject cookies & localStorage
 * inside an isolated browser frame or page context before app scripts run.
 */
export function buildStorageInjectionScript(storageState: StorageState): string {
  const localStorageEntries = storageState.origins.flatMap((origin) => origin.localStorage);
  const cookies = storageState.cookies;

  return `
    (function() {
      try {
        var entries = ${JSON.stringify(localStorageEntries)};
        for (var i = 0; i < entries.length; i++) {
          try {
            window.localStorage.setItem(entries[i].name, entries[i].value);
          } catch (_) {}
        }
        var cookies = ${JSON.stringify(cookies)};
        for (var j = 0; j < cookies.length; j++) {
          var c = cookies[j];
          try {
            document.cookie = encodeURIComponent(c.name) + '=' + encodeURIComponent(c.value) + '; path=' + (c.path || '/');
          } catch (_) {}
        }
      } catch (_) {}
    })();
  `;
}

/**
 * Masks sensitive cookie/token values before displaying storage state summaries in UI or logs.
 */
export function redactStorageState(state: StorageState): StorageState {
  const mask = (val: string): string => {
    if (val.length <= 6) return '***';
    return `${val.slice(0, 3)}***${val.slice(-3)}`;
  };

  return {
    cookies: state.cookies.map((c) => ({ ...c, value: mask(c.value) })),
    origins: state.origins.map((o) => ({
      ...o,
      localStorage: o.localStorage.map((entry) => ({
        name: entry.name,
        value: mask(entry.value),
      })),
    })),
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 50_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

const DEFAULT_LOCAL_KEY_MATERIAL = 'qaforge-local-vault-key-v1';

/**
 * Encrypts raw storage state JSON using AES-GCM-256 via Web Crypto API.
 */
export async function encryptStorageState(
  rawJson: string,
  secret = DEFAULT_LOCAL_KEY_MATERIAL
): Promise<EncryptedStoragePayload | undefined> {
  if (!rawJson.trim() || !globalThis.crypto?.subtle) {
    return undefined;
  }

  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(secret, salt);
  const encoded = new TextEncoder().encode(rawJson);
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded as BufferSource
  );

  return {
    algorithm: 'AES-GCM',
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

/**
 * Decrypts an AES-GCM-256 encrypted storage state payload.
 */
export async function decryptStorageState(
  payload: EncryptedStoragePayload,
  secret = DEFAULT_LOCAL_KEY_MATERIAL
): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }

  const iv = base64ToBytes(payload.iv);
  const salt = base64ToBytes(payload.salt);
  const ciphertext = base64ToBytes(payload.ciphertext);
  const key = await deriveAesKey(secret, salt);
  const plainBuffer = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );

  return new TextDecoder().decode(plainBuffer);
}

export const SAMPLE_STORAGE_STATE_JSON = JSON.stringify(
  {
    cookies: [
      {
        name: 'session_id',
        value: 'st_live_qaforge_98410abc',
        domain: 'staging.app.com',
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ],
    origins: [
      {
        origin: 'https://staging.app.com',
        localStorage: [
          { name: 'auth_role', value: 'admin' },
          { name: 'onboarding_complete', value: 'true' },
        ],
      },
    ],
  },
  null,
  2
);
