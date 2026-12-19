import { useState } from 'react';

export interface SparklinePoint {
  label: string;
  value: number;
}

export function Sparkline({
  points,
  title,
  height = 56,
}: {
  points: SparklinePoint[];
  title: string;
  height?: number;
}) {
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  const width = 260;
  const pad = 6;
  const maxVal = Math.max(1, ...points.map((p) => p.value));

  const coords = points.map((pt, i) => {
    const x = points.length <= 1 ? width / 2 : pad + (i / (points.length - 1)) * (width - pad * 2);
    const y = height - pad - (pt.value / maxVal) * (height - pad * 2);
    return { ...pt, x, y };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const activePt = focusedIdx !== null ? coords[focusedIdx] : null;

  return (
    <div className="space-y-1.5">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-14 w-full overflow-visible"
        role="img"
        aria-label={`${title}: ${points.reduce((s, p) => s + p.value, 0)} total`}
      >
        <title>{title}</title>
        <line
          x1={pad}
          y1={height - pad}
          x2={width - pad}
          y2={height - pad}
          stroke="rgb(var(--forge-border))"
          strokeWidth="1"
        />
        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke="rgb(var(--forge-accent))"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}
        {coords.map((pt, idx) => (
          <circle
            key={pt.label}
            cx={pt.x}
            cy={pt.y}
            r={focusedIdx === idx ? 4 : 2.5}
            fill="rgb(var(--forge-accent))"
            tabIndex={0}
            aria-label={`${pt.label}: ${pt.value}`}
            className="cursor-pointer outline-none focus:stroke-white focus:stroke-2"
            onFocus={() => setFocusedIdx(idx)}
            onBlur={() => setFocusedIdx((prev) => (prev === idx ? null : prev))}
            onMouseEnter={() => setFocusedIdx(idx)}
            onMouseLeave={() => setFocusedIdx((prev) => (prev === idx ? null : prev))}
          >
            <title>
              {pt.label}: {pt.value}
            </title>
          </circle>
        ))}
      </svg>
      <div className="tabular-metrics flex items-center justify-between text-[11px] text-forge-muted">
        <span>{activePt ? activePt.label : points[0]?.label || ''}</span>
        <span className="font-mono text-forge-ink">
          {activePt ? `${activePt.value} signatures` : `${points[points.length - 1]?.label || ''}`}
        </span>
      </div>
    </div>
  );
}

export interface BarListItem {
  id: string;
  label: string;
  value: number;
  maxValue?: number;
  meta: string;
}

export function BarList({
  items,
  title,
  emptyLabel,
}: {
  items: BarListItem[];
  title: string;
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-[4px] border border-dashed border-forge-border px-3 py-4 text-center text-xs text-forge-muted">
        {emptyLabel}
      </div>
    );
  }

  const max = Math.max(0.01, ...items.map((it) => it.maxValue ?? it.value));

  return (
    <ul aria-label={title} className="space-y-2">
      {items.map((item) => {
        const pct = Math.max(2, Math.min(100, Math.round((item.value / max) * 100)));
        return (
          <li
            key={item.id}
            tabIndex={0}
            className="rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-forge-ink" title={item.label}>
                {item.label}
              </span>
              <span className="tabular-metrics shrink-0 font-mono text-[11px] text-forge-muted">
                {item.meta}
              </span>
            </div>
            <svg
              viewBox="0 0 100 4"
              preserveAspectRatio="none"
              className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[2px] bg-forge-border/50"
              role="img"
              aria-label={`${item.label}: ${item.meta}`}
            >
              <title>
                {item.label} ({item.meta})
              </title>
              <rect x="0" y="0" width={pct} height="4" rx="1" fill="rgb(var(--forge-accent))" />
            </svg>
          </li>
        );
      })}
    </ul>
  );
}

export function PercentileStrip({
  label,
  p50Ms,
  p95Ms,
  p99Ms,
  sampleCount,
}: {
  label: string;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  sampleCount: number;
}) {
  const maxMs = Math.max(100, p99Ms, 1);
  const x50 = Math.min(96, Math.max(2, (p50Ms / maxMs) * 100));
  const x95 = Math.min(98, Math.max(x50 + 1, (p95Ms / maxMs) * 100));
  const x99 = 98;

  return (
    <div
      tabIndex={0}
      className="rounded-[4px] border border-forge-border bg-forge-bg px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-forge-accent"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="truncate font-mono text-forge-ink" title={label}>
          {label}
        </span>
        <span className="tabular-metrics font-mono text-[11px] text-forge-muted">
          n={sampleCount} · p50 {p50Ms}ms · p95 {p95Ms}ms · p99 {p99Ms}ms
        </span>
      </div>
      <svg
        viewBox="0 0 100 10"
        className="mt-1.5 h-2.5 w-full"
        role="img"
        aria-label={`${label}: p50 ${p50Ms}ms, p95 ${p95Ms}ms, p99 ${p99Ms}ms (approx +/-1 bucket)`}
      >
        <title>
          {label} latency percentiles: p50 {p50Ms}ms, p95 {p95Ms}ms, p99 {p99Ms}ms (+/-1 log bucket)
        </title>
        <line
          x1="2"
          y1="5"
          x2="98"
          y2="5"
          stroke="rgb(var(--forge-border))"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <line
          x1={x50}
          y1="5"
          x2={x99}
          y2="5"
          stroke="rgb(var(--forge-accent))"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx={x50} cy="5" r="2.2" fill="rgb(var(--forge-ink))" />
        <circle cx={x95} cy="5" r="2.2" fill="rgb(var(--forge-accent))" />
        <circle cx={x99} cy="5" r="2.2" fill="rgb(var(--forge-muted))" />
      </svg>
    </div>
  );
}
