export type GateTone = 'ready' | 'degraded' | 'blocked' | 'running';

interface StatusBadgeProps {
  tone: GateTone;
  label: string;
  className?: string;
}

const STYLE_MAP: Record<
  GateTone,
  { badge: string; shape: 'circle' | 'triangle' | 'square' | 'diamond' }
> = {
  ready: {
    badge:
      'border-emerald-700/40 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/40 dark:text-emerald-300',
    shape: 'circle',
  },
  degraded: {
    badge:
      'border-amber-700/40 bg-amber-500/10 text-amber-800 dark:border-amber-400/40 dark:text-amber-300',
    shape: 'triangle',
  },
  blocked: {
    badge:
      'border-rose-700/40 bg-rose-500/10 text-rose-800 dark:border-rose-400/40 dark:text-rose-300',
    shape: 'square',
  },
  running: {
    badge: 'border-sky-700/40 bg-sky-500/10 text-sky-800 dark:border-sky-400/40 dark:text-sky-300',
    shape: 'diamond',
  },
};

function GeometricMarker({ shape }: { shape: 'circle' | 'triangle' | 'square' | 'diamond' }) {
  return (
    <svg
      width="8"
      height="8"
      viewBox="0 0 8 8"
      className="shrink-0 fill-current"
      aria-hidden="true"
    >
      {shape === 'circle' && <circle cx="4" cy="4" r="3.5" />}
      {shape === 'square' && <rect x="1" y="1" width="6" height="6" />}
      {shape === 'triangle' && <polygon points="4,0.8 7.4,7 0.6,7" />}
      {shape === 'diamond' && <polygon points="4,0.5 7.5,4 4,7.5 0.5,4" />}
    </svg>
  );
}

export function StatusBadge({ tone, label, className = '' }: StatusBadgeProps) {
  const cfg = STYLE_MAP[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${cfg.badge} ${className}`}
    >
      <GeometricMarker shape={cfg.shape} />
      <span>{label}</span>
    </span>
  );
}
