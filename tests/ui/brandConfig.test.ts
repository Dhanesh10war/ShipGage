import { describe, expect, it } from 'vitest';
import { getBrandConfig } from '../../src/config/brand';

describe('Track 3 — Centralized brand & operator config', () => {
  it('preserves compliance placeholders and default CLI binary when env vars are unset', () => {
    const cfg = getBrandConfig({});
    expect(cfg.name).toBe('ShipGage');
    expect(cfg.cliBin).toBe('shipgage');
    expect(cfg.domain).toBe('shipgage.dev');
    expect(cfg.legalEntity).toBe('[TO FILL: Legal Entity Name]');
    expect(cfg.legalAddress).toBe('[TO FILL: Registered Address & Country]');
    expect(cfg.supportEmail).toBe('[TO FILL: support@yourdomain.com]');
  });

  it('supports zero-code rebranding via VITE_BRAND_* environment overrides', () => {
    const cfg = getBrandConfig({
      VITE_BRAND_NAME: 'VerityGate',
      VITE_CLI_BIN_NAME: 'veritygate-agent',
      VITE_BRAND_DOMAIN: 'veritygate.io',
      VITE_SUPPORT_EMAIL: 'security@veritygate.io',
      VITE_LEGAL_ENTITY: 'VerityGate Labs Inc.',
      VITE_LEGAL_ADDRESS: '100 Main St, Austin, TX, USA',
    });

    expect(cfg).toEqual({
      name: 'VerityGate',
      cliBin: 'veritygate-agent',
      domain: 'veritygate.io',
      supportEmail: 'security@veritygate.io',
      legalEntity: 'VerityGate Labs Inc.',
      legalAddress: '100 Main St, Austin, TX, USA',
    });
  });
});
