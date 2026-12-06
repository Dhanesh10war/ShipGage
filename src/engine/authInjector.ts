import type {
  EncryptedStoragePayload,
  Project,
  StorageState,
  StorageStateCookie,
  StorageStateOrigin,
  VaultKeyMode,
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

const VAULT_IDB_NAME = 'qaforge_vault_db';
const VAULT_IDB_STORE = 'vault_keys';
const DEVICE_KEY_RECORD_ID = 'device_master_secret';

let ephemeralDeviceSecret: string | null = null;
let sessionPassphrase: string | null = null;

function generateRandomSecretHex(): string {
  const bytes = new Uint8Array(32);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Sets or clears the operator's in-memory vault passphrase for the current session.
 * Never persisted to localStorage or disk.
 */
export function setSessionVaultPassphrase(passphrase: string | null): void {
  sessionPassphrase = passphrase && passphrase.trim() ? passphrase.trim() : null;
}

export function getSessionVaultPassphrase(): string | null {
  return sessionPassphrase;
}

/**
 * Retrieves or generates a random 256-bit per-device vault key stored in IndexedDB
 * (kept separate from localStorage project metadata; falls back to memory in test envs).
 */
export async function getOrCreateDeviceVaultSecret(): Promise<string> {
  if (ephemeralDeviceSecret) return ephemeralDeviceSecret;

  if (typeof indexedDB !== 'undefined') {
    const existing = await new Promise<string | null>((resolve) => {
      try {
        const req = indexedDB.open(VAULT_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(VAULT_IDB_STORE)) {
            db.createObjectStore(VAULT_IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(VAULT_IDB_STORE, 'readonly');
          const getReq = tx.objectStore(VAULT_IDB_STORE).get(DEVICE_KEY_RECORD_ID);
          getReq.onsuccess = () => {
            const val = (getReq.result as { secret?: string } | undefined)?.secret ?? null;
            db.close();
            resolve(val);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (existing) {
      ephemeralDeviceSecret = existing;
      return existing;
    }
  }

  const created = generateRandomSecretHex();
  ephemeralDeviceSecret = created;

  if (typeof indexedDB !== 'undefined') {
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.open(VAULT_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(VAULT_IDB_STORE)) {
            db.createObjectStore(VAULT_IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(VAULT_IDB_STORE, 'readwrite');
          tx.objectStore(VAULT_IDB_STORE).put({ id: DEVICE_KEY_RECORD_ID, secret: created });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return created;
}

/**
 * Encrypts raw storage state JSON using AES-GCM-256 via Web Crypto API and an explicit secret.
 */
export async function encryptStorageState(
  rawJson: string,
  secret: string,
  keyMode: VaultKeyMode = 'passphrase'
): Promise<EncryptedStoragePayload | undefined> {
  if (!rawJson.trim() || !secret.trim() || !globalThis.crypto?.subtle) {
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
    keyMode,
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

/**
 * Decrypts an AES-GCM-256 encrypted storage state payload using the provided secret.
 */
export async function decryptStorageState(
  payload: EncryptedStoragePayload,
  secret: string
): Promise<string> {
  if (!secret.trim()) {
    throw new Error('Vault passphrase is required to decrypt storage state.');
  }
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

/**
 * Envelope Encryption (KMS-ready):
 * Generates a fresh 256-bit Data Encryption Key (DEK) per storage payload, encrypts
 * the storage state with the DEK (AES-GCM-256), and wraps the DEK with the master KEK.
 * Allows headless CI workers to unwrap DEKs non-interactively using an env/KMS secret.
 */
export async function encryptStorageStateWithEnvelope(
  rawJson: string,
  masterKek: string,
  kekId = 'kms-master-v1'
): Promise<EncryptedStoragePayload | undefined> {
  if (!rawJson.trim() || !masterKek.trim() || !globalThis.crypto?.subtle) {
    return undefined;
  }

  const dekHex = generateRandomSecretHex();
  const dataPayload = await encryptStorageState(rawJson, dekHex, 'envelope-kms');
  if (!dataPayload) return undefined;

  const wrappedDekPayload = await encryptStorageState(dekHex, masterKek, 'envelope-kms');
  if (!wrappedDekPayload) return undefined;

  return {
    algorithm: 'AES-GCM',
    keyMode: 'envelope-kms',
    iv: dataPayload.iv,
    salt: dataPayload.salt,
    ciphertext: dataPayload.ciphertext,
    wrappedDek: JSON.stringify({
      iv: wrappedDekPayload.iv,
      salt: wrappedDekPayload.salt,
      ciphertext: wrappedDekPayload.ciphertext,
    }),
    kekId,
  };
}

/**
 * Unwraps the DEK using the master KEK and decrypts an envelope-encrypted storage state.
 */
export async function decryptStorageStateWithEnvelope(
  payload: EncryptedStoragePayload,
  masterKek: string
): Promise<string> {
  if (!payload.wrappedDek) {
    throw new Error('Missing wrappedDek on envelope-kms payload.');
  }
  const wrapped = JSON.parse(payload.wrappedDek) as {
    iv: string;
    salt: string;
    ciphertext: string;
  };
  const dekHex = await decryptStorageState(
    {
      algorithm: 'AES-GCM',
      keyMode: 'envelope-kms',
      iv: wrapped.iv,
      salt: wrapped.salt,
      ciphertext: wrapped.ciphertext,
    },
    masterKek
  );
  return decryptStorageState(payload, dekHex);
}

/**
 * Non-interactive storage state resolver for CI workers & CLI audits.
 * Uses plaintext `storageStateJson` if present in memory, or decrypts `encryptedStorageState`
 * (`envelope-kms` or `passphrase`) using a CI/KMS worker secret.
 */
export async function resolveWorkerStorageState(
  project: Pick<Project, 'storageStateJson' | 'encryptedStorageState'>,
  workerSecret?: string
): Promise<string | undefined> {
  if (project.storageStateJson?.trim()) {
    return project.storageStateJson;
  }
  const enc = project.encryptedStorageState;
  if (!enc) return undefined;

  if (enc.keyMode === 'envelope-kms') {
    if (!workerSecret?.trim()) {
      throw new Error('CI worker secret (KEK) is required to unwrap envelope-kms storage state.');
    }
    return decryptStorageStateWithEnvelope(enc, workerSecret.trim());
  }

  if (enc.keyMode === 'passphrase') {
    if (!workerSecret?.trim()) {
      throw new Error('Vault passphrase secret is required for non-interactive worker execution.');
    }
    return decryptStorageState(enc, workerSecret.trim());
  }

  const deviceSecret = await getOrCreateDeviceVaultSecret();
  return decryptStorageState(enc, deviceSecret);
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32Secret(secret: string): Uint8Array {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

/**
 * Generates an RFC 6238 TOTP verification code using Web Crypto HMAC-SHA1
 * so automated worker logins can complete MFA/2FA challenges unattended.
 */
export async function generateTotpCode(
  base32Secret: string,
  timestampMs = Date.now(),
  digits = 6,
  stepSec = 30
): Promise<string> {
  const keyBytes = decodeBase32Secret(base32Secret);
  if (keyBytes.length === 0) {
    throw new Error('Invalid Base32 TOTP secret.');
  }
  let counter = Math.floor(timestampMs / 1000 / stepSec);
  const counterBytes = new Uint8Array(8);
  for (let i = 7; i >= 0; i -= 1) {
    counterBytes[i] = counter & 0xff;
    counter = Math.floor(counter / 256);
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto is required for TOTP code generation.');
  }
  const keyCopy = new Uint8Array(keyBytes.byteLength);
  keyCopy.set(keyBytes);
  const hmacKey = await subtle.importKey('raw', keyCopy, { name: 'HMAC', hash: 'SHA-1' }, false, [
    'sign',
  ]);
  const sigBuf = new Uint8Array(await subtle.sign('HMAC', hmacKey, counterBytes));
  const offset = sigBuf[sigBuf.length - 1] & 0x0f;
  const binCode =
    ((sigBuf[offset] & 0x7f) << 24) |
    ((sigBuf[offset + 1] & 0xff) << 16) |
    ((sigBuf[offset + 2] & 0xff) << 8) |
    (sigBuf[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binCode % mod).padStart(digits, '0');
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
