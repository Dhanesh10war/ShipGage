import { describe, expect, it } from 'vitest';
import {
  decryptStorageState,
  encryptStorageState,
  parseStorageState,
  redactStorageState,
  SAMPLE_STORAGE_STATE_JSON,
} from '../../src/engine/authInjector';

describe('Storage State Injector (Day 2)', () => {
  it('parses standard Playwright storageState JSON with cookies and origins', () => {
    const res = parseStorageState(SAMPLE_STORAGE_STATE_JSON, 'https://staging.app.com');
    expect(res.valid).toBe(true);
    expect(res.cookieCount).toBe(1);
    expect(res.localStorageKeyCount).toBe(2);
    expect(res.storageState.cookies[0].name).toBe('session_id');
    expect(res.storageState.origins[0].localStorage[0].name).toBe('auth_role');
  });

  it('supports shorthand token and localStorage dictionary JSON', () => {
    const res = parseStorageState(
      JSON.stringify({ token: 'jwt_abc123456', localStorage: { theme: 'dark' } }),
      'https://staging.example.com'
    );
    expect(res.valid).toBe(true);
    expect(res.cookieCount).toBe(1);
    expect(res.storageState.cookies[0].domain).toBe('staging.example.com');
    expect(res.storageState.cookies[0].secure).toBe(true);
    expect(res.localStorageKeyCount).toBe(1);
  });

  it('rejects malformed JSON cleanly', () => {
    const res = parseStorageState('{ invalid json', 'https://staging.app.com');
    expect(res.valid).toBe(false);
    expect(res.error).toContain('Invalid JSON');
  });

  it('redacts sensitive cookie and localStorage values', () => {
    const parsed = parseStorageState(SAMPLE_STORAGE_STATE_JSON, 'https://staging.app.com');
    const redacted = redactStorageState(parsed.storageState);
    expect(redacted.cookies[0].value).not.toContain('98410');
    expect(redacted.cookies[0].value).toContain('***');
  });

  it('encrypts and decrypts storage state with AES-GCM-256 when Web Crypto is available', async () => {
    const encrypted = await encryptStorageState(SAMPLE_STORAGE_STATE_JSON);
    if (encrypted) {
      expect(encrypted.algorithm).toBe('AES-GCM');
      expect(encrypted.ciphertext).not.toContain('session_id');
      const plain = await decryptStorageState(encrypted);
      expect(plain).toBe(SAMPLE_STORAGE_STATE_JSON);
    }
  });
});
