import crypto from 'node:crypto';

/**
 * Fixed-capacity circular reservoir storing latency samples for exact sliding-window P50/P95/P99
 * computation without unbounded heap growth.
 */
class LatencyReservoir {
  /** @param {number} [maxSamples] */
  constructor(maxSamples = 512) {
    this.maxSamples = Math.max(16, maxSamples);
    /** @type {number[]} */
    this.samples = [];
    this.cursor = 0;
    this.totalCount = 0;
    this.sumMs = 0;
  }

  /** @param {number} valueMs */
  record(valueMs) {
    if (!Number.isFinite(valueMs) || valueMs < 0) return;
    const rounded = Math.round(valueMs * 100) / 100;
    this.totalCount += 1;
    this.sumMs += rounded;
    if (this.samples.length < this.maxSamples) {
      this.samples.push(rounded);
    } else {
      this.samples[this.cursor] = rounded;
      this.cursor = (this.cursor + 1) % this.maxSamples;
    }
  }

  snapshot() {
    if (this.samples.length === 0) {
      return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    /** @param {number} q */
    const pct = (q) => {
      const idx = Math.min(
        sorted.length - 1,
        Math.max(0, Math.ceil((q / 100) * sorted.length) - 1)
      );
      return sorted[idx];
    };
    return {
      count: this.totalCount,
      windowSize: sorted.length,
      p50Ms: pct(50),
      p95Ms: pct(95),
      p99Ms: pct(99),
      maxMs: sorted[sorted.length - 1],
      meanMs: Math.round((this.sumMs / this.totalCount) * 100) / 100,
    };
  }
}

/**
 * Generates or validates an incoming W3C / QAForge trace identifier for request -> queue -> runner
 * correlation.
 *
 * @param {string | string[] | undefined} headerVal
 * @returns {string}
 */
export function resolveOrCreateTraceId(headerVal) {
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (typeof raw === 'string') {
    const clean = raw.trim();
    if (/^[a-zA-Z0-9_-]{8,64}$/.test(clean)) {
      return clean;
    }
  }
  return `tr-${crypto.randomBytes(12).toString('hex')}`;
}

/**
 * Creates a lightweight telemetry & SLO registry shared by Control Plane, Executor, and Broker.
 */
export function createBackendTelemetry() {
  const startedAtMs = Date.now();
  const reservoirs = {
    queueWaitMs: new LatencyReservoir(),
    startupMs: new LatencyReservoir(),
    executionMs: new LatencyReservoir(),
    artifactUploadMs: new LatencyReservoir(),
    dbQueryMs: new LatencyReservoir(),
  };

  const counters = {
    coldStartsTotal: 0,
    warmReusesTotal: 0,
    artifactDedupHitsTotal: 0,
    artifactDedupBytesSavedTotal: 0,
    backpressureRejectionsTotal: 0,
    fairQueueClaimsTotal: 0,
    replayFlipsTotal: 0,
    setupCacheHitsTotal: 0,
    setupCacheMissesTotal: 0,
  };

  return {
    /**
     * @param {keyof typeof reservoirs} metric
     * @param {number} durationMs
     */
    observeDuration(metric, durationMs) {
      reservoirs[metric]?.record(durationMs);
    },

    /**
     * @param {'coldStartsTotal' | 'warmReusesTotal' | 'artifactDedupHitsTotal' | 'artifactDedupBytesSavedTotal' | 'backpressureRejectionsTotal' | 'fairQueueClaimsTotal' | 'replayFlipsTotal' | 'setupCacheHitsTotal' | 'setupCacheMissesTotal'} name
     * @param {number} [delta]
     */
    increment(name, delta = 1) {
      if (name in counters && Number.isFinite(delta)) {
        counters[name] += delta;
      }
    },

    /**
     * Builds structured trace-correlated JSON log record.
     *
     * @param {{
     *   traceId: string;
     *   spanName: string;
     *   orgId?: string;
     *   projectId?: string;
     *   jobId?: string;
     *   attemptId?: string;
     *   durationMs?: number;
     *   status?: 'ok' | 'error';
     *   attrs?: Record<string, unknown>;
     * }} span
     */
    formatSpanRecord(span) {
      return {
        ts: new Date().toISOString(),
        trace_id: span.traceId,
        span: span.spanName,
        tenant_id: span.orgId || null,
        project_id: span.projectId || null,
        job_id: span.jobId || null,
        attempt_id: span.attemptId || null,
        duration_ms: typeof span.durationMs === 'number' ? Math.round(span.durationMs) : undefined,
        status: span.status || 'ok',
        ...(span.attrs || {}),
      };
    },

    snapshot() {
      const startupSnap = reservoirs.startupMs.snapshot();
      const totalStarts = counters.coldStartsTotal + counters.warmReusesTotal;
      return {
        uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
        counters: { ...counters },
        warmPoolHitRatio:
          totalStarts > 0 ? Math.round((counters.warmReusesTotal / totalStarts) * 1000) / 1000 : 0,
        slo: {
          queueWait: reservoirs.queueWaitMs.snapshot(),
          startup: startupSnap,
          execution: reservoirs.executionMs.snapshot(),
          artifactUpload: reservoirs.artifactUploadMs.snapshot(),
          dbQuery: reservoirs.dbQueryMs.snapshot(),
        },
      };
    },
  };
}
