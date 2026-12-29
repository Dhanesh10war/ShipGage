import type { ReactNode } from 'react';

interface BandHeaderProps {
  eyebrow: string;
  headline: ReactNode;
  lede: string;
}

/**
 * Structural band opener: 11px mono eyebrow with a hairline flexing to the right edge,
 * followed by a two-column bottom-aligned head (left 20ch headline, right 15px/1.7 lede)
 * collapsing to a single column below 820px.
 */
export function BandHeader({ eyebrow, headline, lede }: BandHeaderProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <span className="shrink-0 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted">
          {eyebrow}
        </span>
        <div className="h-px flex-1 bg-forge-border" aria-hidden="true" />
      </div>

      <div className="grid grid-cols-1 gap-6 min-[820px]:grid-cols-12 min-[820px]:items-end min-[820px]:gap-10">
        <h2 className="max-w-[20ch] font-display text-[clamp(2rem,4.6vw,3.6rem)] font-light leading-[1.02] tracking-[-0.04em] text-forge-ink min-[820px]:col-span-7">
          {headline}
        </h2>
        <p className="text-[15px] font-light leading-[1.7] text-forge-muted min-[820px]:col-span-5">
          {lede}
        </p>
      </div>
    </div>
  );
}
