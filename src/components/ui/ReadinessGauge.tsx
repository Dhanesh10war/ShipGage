import { StatusBadge, type GateTone } from './StatusBadge';

interface ReadinessGaugeProps {
  score: number;
  threshold?: number;
  tone: GateTone;
  statusLabel: string;
  caption?: string;
}

export function ReadinessGauge({
  score,
  threshold = 90,
  tone,
  statusLabel,
  caption = 'Release Gate Threshold',
}: ReadinessGaugeProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const radius = 52;
  const arcLength = Math.PI * radius;
  const filledLength = (clamped / 100) * arcLength;
  const thresholdAngle = Math.PI - (threshold / 100) * Math.PI;
  const tx1 = 70 + (radius - 7) * Math.cos(thresholdAngle);
  const ty1 = 68 - (radius - 7) * Math.sin(thresholdAngle);
  const tx2 = 70 + (radius + 6) * Math.cos(thresholdAngle);
  const ty2 = 68 - (radius + 6) * Math.sin(thresholdAngle);

  const strokeClass =
    tone === 'ready'
      ? 'text-emerald-500'
      : tone === 'degraded'
        ? 'text-amber-500'
        : tone === 'running'
          ? 'text-sky-500'
          : 'text-rose-500';

  return (
    <div className="flex items-center justify-between gap-4 border-b border-forge-border px-4 py-3">
      <div className="flex items-center gap-4">
        <div
          role="meter"
          aria-label="Release readiness score"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clamped}
          className="relative shrink-0"
        >
          <svg width="116" height="64" viewBox="0 0 140 76" className="overflow-visible">
            <path
              d={`M ${70 - radius} 68 A ${radius} ${radius} 0 0 1 ${70 + radius} 68`}
              fill="none"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinecap="butt"
              className="text-forge-border"
            />
            <path
              d={`M ${70 - radius} 68 A ${radius} ${radius} 0 0 1 ${70 + radius} 68`}
              fill="none"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinecap="butt"
              strokeDasharray={`${filledLength} ${arcLength}`}
              className={`transition-[stroke-dasharray] duration-300 ${strokeClass}`}
            />
            <line
              x1={tx1}
              y1={ty1}
              x2={tx2}
              y2={ty2}
              stroke="currentColor"
              strokeWidth="2"
              className="text-forge-ink"
            />
            <text
              x="70"
              y="58"
              textAnchor="middle"
              className="tabular-metrics fill-forge-ink font-mono text-[22px] font-bold"
            >
              {clamped}
            </text>
          </svg>
        </div>

        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={tone} label={statusLabel} />
            <span className="tabular-metrics font-mono text-[11px] text-forge-muted">
              {clamped}/100 Score
            </span>
          </div>
          <p className="font-mono text-[11px] text-forge-muted">
            {caption}: &gt;= {threshold} required
          </p>
        </div>
      </div>
    </div>
  );
}
