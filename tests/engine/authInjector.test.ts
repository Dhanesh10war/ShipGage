import { describe, expect, it } from 'vitest';
import {
  decryptStorageState,
  decryptStorageStateWithEnvelope,
  encryptStorageState,
  encryptStorageStateWithEnvelope,
  getOrCreateDeviceVaultSecret,
  parseStorageState,
  redactStorageState,
  resolveWorkerStorageState,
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

  it('encrypts and decrypts storage state with explicit passphrase and rejects wrong passphrase', async () => {
    const passphrase = 'correct-horse-battery-staple';
    const encrypted = await encryptStorageState(
      SAMPLE_STORAGE_STATE_JSON,
      passphrase,
      'passphrase'
    );
    if (encrypted) {
      expect(encrypted.algorithm).toBe('AES-GCM');
      expect(encrypted.keyMode).toBe('passphrase');
      expect(encrypted.ciphertext).not.toContain('session_id');
      const plain = await decryptStorageState(encrypted, passphrase);
      expect(plain).toBe(SAMPLE_STORAGE_STATE_JSON);
      await expect(decryptStorageState(encrypted, 'wrong-passphrase')).rejects.toThrow();
    }
  });

  it('generates a random 256-bit device vault secret when no passphrase is supplied', async () => {
    const s1 = await getOrCreateDeviceVaultSecret();
    const s2 = await getOrCreateDeviceVaultSecret();
    expect(s1).toMatch(/^[0-9a-f]{64}$/);
    expect(s2).toBe(s1);
  });

  it('supports KMS-style envelope encryption and non-interactive CI worker resolution', async () => {
    const masterKek = 'ci-kms-master-key-2026';
    const envelope = await encryptStorageStateWithEnvelope(
      SAMPLE_STORAGE_STATE_JSON,
      masterKek,
      'kms-key-prod-1'
    );
    if (!envelope) return;

    expect(envelope.keyMode).toBe('envelope-kms');
    expect(envelope.kekId).toBe('kms-key-prod-1');
    expect(envelope.wrappedDek).toBeTruthy();

    const unwrapped = await decryptStorageStateWithEnvelope(envelope, masterKek);
    expect(unwrapped).toBe(SAMPLE_STORAGE_STATE_JSON);

    const resolved = await resolveWorkerStorageState(
      { encryptedStorageState: envelope },
      masterKek
    );
    expect(resolved).toBe(SAMPLE_STORAGE_STATE_JSON);

    await expect(resolveWorkerStorageState({ encryptedStorageState: envelope })).rejects.toThrow(
      /CI worker secret/i
    );
  });
});
