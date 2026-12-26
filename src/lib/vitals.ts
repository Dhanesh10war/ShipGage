import { isTelemetryOptedOut } from '../engine/telemetryEvents';
import { scrubStringSecrets } from '../engine/urlSecurity';

export interface ClientErrorRecord {
  refId: string;
  source: 'react-boundary' | 'window-error' | 'unhandled-rejection';
  message: string;
  pathname: string;
  timestamp: string;
}

export interface WebVitalMetric {
  name: 'LCP' | 'CLS' | 'INP';
  value: number;
  rating: 'good' | 'needs-improvement' | 'poor';
  pathname: string;
  timestamp: string;
}

let observabilityInitialized = false;

export function createErrorReferenceId(): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `ERR-${hex.toUpperCase()}`;
}

export function rateWebVital(
  name: WebVitalMetric['name'],
  value: number
): WebVitalMetric['rating'] {
  if (name === 'LCP') {
    return value <= 2500 ? 'good' : value <= 4000 ? 'needs-improvement' : 'poor';
  }
  if (name === 'CLS') {
    return value <= 0.1 ? 'good' : value <= 0.25 ? 'needs-improvement' : 'poor';
  }
  return value <= 200 ? 'good' : value <= 500 ? 'needs-improvement' : 'poor';
}

function dispatchTelemetryBeacon(endpoint: string | undefined, payload: unknown): void {
  if (!endpoint || typeof window === 'undefined' || isTelemetryOptedOut()) {
    return;
  }
  const body = JSON.stringify(payload);
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon(endpoint, blob);
      return;
    } catch {
      // Fallback to keepalive fetch
    }
  }
  if (typeof fetch === 'function') {
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  }
}

export function reportClientError(
  error: unknown,
  source: ClientErrorRecord['source'],
  refId = createErrorReferenceId()
): ClientErrorRecord {
  const rawMessage =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : 'Unexpected client runtime error';
  const record: ClientErrorRecord = {
    refId,
    source,
    message: scrubStringSecrets(rawMessage).slice(0, 240),
    pathname: typeof window !== 'undefined' ? window.location.pathname : '/',
    timestamp: new Date().toISOString(),
  };

  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error(JSON.stringify({ level: 'error', event: 'client_error', ...record }));
  }

  const endpoint = import.meta.env.VITE_ERROR_REPORT_ENDPOINT?.trim();
  dispatchTelemetryBeacon(endpoint, record);
  return record;
}

export function recordWebVital(metric: Omit<WebVitalMetric, 'rating' | 'timestamp'>): void {
  if (isTelemetryOptedOut()) {
    return;
  }
  const record: WebVitalMetric = {
    ...metric,
    value: Math.round(metric.value * 1000) / 1000,
    rating: rateWebVital(metric.name, metric.value),
    timestamp: new Date().toISOString(),
  };

  const endpoint = import.meta.env.VITE_VITALS_ENDPOINT?.trim();
  dispatchTelemetryBeacon(endpoint, { event: 'web_vital', ...record });
}

export function initClientObservability(): void {
  if (observabilityInitialized || typeof window === 'undefined') {
    return;
  }
  observabilityInitialized = true;

  window.addEventListener('error', (event) => {
    reportClientError(event.error ?? event.message, 'window-error');
  });

  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason, 'unhandled-rejection');
  });

  if (typeof PerformanceObserver === 'undefined') {
    return;
  }

  const pathname = window.location.pathname;

  try {
    const lcpObserver = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last && typeof last.startTime === 'number') {
        recordWebVital({ name: 'LCP', value: last.startTime, pathname });
      }
    });
    lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    // Browser does not support largest-contentful-paint observer
  }

  try {
    let clsScore = 0;
    const clsObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<
        PerformanceEntry & { hadRecentInput?: boolean; value?: number }
      >) {
        if (!entry.hadRecentInput && typeof entry.value === 'number') {
          clsScore += entry.value;
        }
      }
      if (clsScore > 0) {
        recordWebVital({ name: 'CLS', value: clsScore, pathname });
      }
    });
    clsObserver.observe({ type: 'layout-shift', buffered: true });
  } catch {
    // Browser does not support layout-shift observer
  }

  try {
    const inpObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Array<PerformanceEntry & { duration?: number }>) {
        if (typeof entry.duration === 'number' && entry.duration > 0) {
          recordWebVital({ name: 'INP', value: entry.duration, pathname });
        }
      }
    });
    inpObserver.observe({ type: 'event', buffered: true });
  } catch {
    // Browser does not support event timing observer
  }
}
