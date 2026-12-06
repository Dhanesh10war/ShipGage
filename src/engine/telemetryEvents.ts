export type ProductEventName =
  | 'audit_started'
  | 'audit_completed'
  | 'audit_aborted'
  | 'defect_verified'
  | 'flaky_blocked'
  | 'spec_edited'
  | 'spec_regenerated'
  | 'spec_verified'
  | 'spec_exported'
  | 'issue_published'
  | 'slack_dispatched'
  | 'theme_changed';

export interface ProductAnalyticsEvent {
  id: string;
  name: ProductEventName;
  timestamp: string;
  properties: Record<string, string | number | boolean>;
}

const ANALYTICS_STORAGE_KEY = 'qaforge_analytics_v1';
const MAX_STORED_EVENTS = 200;

function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function loadProductEvents(): ProductAnalyticsEvent[] {
  if (!hasLocalStorage()) return [];
  try {
    const raw = window.localStorage.getItem(ANALYTICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ProductAnalyticsEvent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearProductEvents(): void {
  if (!hasLocalStorage()) return;
  try {
    window.localStorage.removeItem(ANALYTICS_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

/**
 * Records a privacy-safe structured product telemetry event without external beacons or PII.
 */
export function trackProductEvent(
  name: ProductEventName,
  properties: Record<string, string | number | boolean> = {}
): ProductAnalyticsEvent {
  const event: ProductAnalyticsEvent = {
    id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    timestamp: new Date().toISOString(),
    properties,
  };

  if (hasLocalStorage()) {
    try {
      const next = [event, ...loadProductEvents()].slice(0, MAX_STORED_EVENTS);
      window.localStorage.setItem(ANALYTICS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }

  return event;
}
