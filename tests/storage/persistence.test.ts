import { beforeEach, describe, expect, it } from 'vitest';
import {
  encryptStorageState,
  getOrCreateDeviceVaultSecret,
  SAMPLE_STORAGE_STATE_JSON,
  setSessionVaultPassphrase,
} from '../../src/engine/authInjector';
import { hydrateProjects, loadProjects, saveProjects } from '../../src/storage/persistence';
import type { Project } from '../../src/types';

describe('Encrypted Storage State Persistence & Hydration (Day 2)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setSessionVaultPassphrase(null);
  });

  it('omits plaintext storageStateJson from localStorage and hydrates device-vault projects on load', async () => {
    const deviceSecret = await getOrCreateDeviceVaultSecret();
    const encrypted = await encryptStorageState(
      SAMPLE_STORAGE_STATE_JSON,
      deviceSecret,
      'device-vault'
    );

    const project: Project = {
      id: 'proj-vault-device',
      name: 'Device Vault App',
      baseUrl: 'https://staging.app.com',
      allowedDomains: ['staging.app.com'],
      destructiveActionsBlocked: true,
      storageStateJson: SAMPLE_STORAGE_STATE_JSON,
      encryptedStorageState: encrypted,
      createdAt: '2026-11-30T10:00:00.000Z',
    };

    saveProjects([project]);

    const rawStored = window.localStorage.getItem('qaforge_projects_v1') || '';
    expect(rawStored).not.toContain('st_live_qaforge_98410abc');
    expect(rawStored).not.toContain('storageStateJson');

    const loaded = loadProjects();
    expect(loaded[0].storageStateJson).toBeUndefined();
    expect(loaded[0].storageStateLocked).toBe(Boolean(encrypted));

    const hydrated = await hydrateProjects(loaded);
    if (encrypted) {
      expect(hydrated[0].storageStateJson).toBe(SAMPLE_STORAGE_STATE_JSON);
      expect(hydrated[0].storageStateLocked).toBe(false);
    }
  });

  it('keeps passphrase-encrypted projects locked until the correct passphrase is provided', async () => {
    const encrypted = await encryptStorageState(
      SAMPLE_STORAGE_STATE_JSON,
      'studio-secret-pass',
      'passphrase'
    );
    if (!encrypted) return;

    const project: Project = {
      id: 'proj-vault-pass',
      name: 'Passphrase Vault App',
      baseUrl: 'https://staging.app.com',
      allowedDomains: ['staging.app.com'],
      destructiveActionsBlocked: true,
      storageStateJson: SAMPLE_STORAGE_STATE_JSON,
      encryptedStorageState: encrypted,
      createdAt: '2026-11-30T10:00:00.000Z',
    };

    saveProjects([project]);
    const loaded = loadProjects();

    const lockedResult = await hydrateProjects(loaded);
    expect(lockedResult[0].storageStateLocked).toBe(true);
    expect(lockedResult[0].storageStateJson).toBeUndefined();

    const wrongResult = await hydrateProjects(loaded, 'wrong-pass');
    expect(wrongResult[0].storageStateLocked).toBe(true);
    expect(wrongResult[0].storageStateJson).toBeUndefined();

    const unlockedResult = await hydrateProjects(loaded, 'studio-secret-pass');
    expect(unlockedResult[0].storageStateLocked).toBe(false);
    expect(unlockedResult[0].storageStateJson).toBe(SAMPLE_STORAGE_STATE_JSON);
  });
});
