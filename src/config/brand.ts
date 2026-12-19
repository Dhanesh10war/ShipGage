/**
 * Centralized brand and operator metadata configuration.
 *
 * Defaults preserve existing QAForge branding and legal compliance `[TO FILL]`
 * placeholders until the operator sets `VITE_BRAND_*` environment variables at build time.
 */

export interface BrandConfig {
  name: string;
  cliBin: string;
  domain: string;
  supportEmail: string;
  legalEntity: string;
  legalAddress: string;
}

const DEFAULT_BRAND: BrandConfig = {
  name: 'ShipGage',
  cliBin: 'shipgage',
  domain: 'shipgage.dev',
  supportEmail: '[TO FILL: support@yourdomain.com]',
  legalEntity: '[TO FILL: Legal Entity Name]',
  legalAddress: '[TO FILL: Registered Address & Country]',
};

/**
 * Resolves brand configuration from Vite public env variables or an explicit override map.
 */
export function getBrandConfig(env?: Record<string, unknown>): BrandConfig {
  const source: Record<string, unknown> =
    env ??
    (typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env === 'object'
      ? (import.meta.env as Record<string, unknown>)
      : {});

  const pick = (key: string, fallback: string): string => {
    const val = source[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback;
  };

  const name = pick('VITE_BRAND_NAME', DEFAULT_BRAND.name);
  const supportEmail = pick('VITE_SUPPORT_EMAIL', DEFAULT_BRAND.supportEmail);

  return {
    name,
    cliBin: pick('VITE_CLI_BIN_NAME', DEFAULT_BRAND.cliBin),
    domain: pick('VITE_BRAND_DOMAIN', DEFAULT_BRAND.domain),
    supportEmail,
    legalEntity: pick('VITE_LEGAL_ENTITY', DEFAULT_BRAND.legalEntity),
    legalAddress: pick('VITE_LEGAL_ADDRESS', DEFAULT_BRAND.legalAddress),
  };
}

export const BRAND: Readonly<BrandConfig> = getBrandConfig();
