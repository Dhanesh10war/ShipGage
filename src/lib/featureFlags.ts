export type FeatureFlagName =
  | 'FF_DISTRIBUTED'
  | 'FF_ENGINE_V2'
  | 'FF_FIX_PATCHES'
  | 'FF_ANALYTICS'
  | 'FF_SHARE'
  | 'FF_DEPLOYMENTS';

/**
 * Evaluates a QAForge feature flag cleanly on both client (`VITE_FF_*`) and server/test (`QAFORGE_FF_*`)
 * runtimes. All upgrade waves default OFF so `main` stays safely releasable.
 */
export function isFeatureEnabled(
  flag: FeatureFlagName,
  envOverride?: Record<string, string | undefined>
): boolean {
  const metaEnv =
    typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, unknown> }).env
      ? (import.meta as { env: Record<string, unknown> }).env
      : undefined;

  if (envOverride) {
    return envOverride[`QAFORGE_${flag}`] === 'true' || envOverride[`VITE_${flag}`] === 'true';
  }

  if (metaEnv && metaEnv[`VITE_${flag}`] === 'true') {
    return true;
  }

  if (typeof process !== 'undefined' && process.env) {
    return process.env[`QAFORGE_${flag}`] === 'true' || process.env[`VITE_${flag}`] === 'true';
  }

  return false;
}
