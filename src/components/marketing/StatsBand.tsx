const STAT_CELLS = [
  {
    leading: '2',
    suffix: '/2',
    caption: 'Isolated browser replays required before a PR check turns blocking.',
  },
  {
    leading: '6',
    suffix: 'x',
    caption: 'Runtime failure vectors inspected per crawl, from crashes to GraphQL 200 errors.',
  },
  {
    leading: '0',
    suffix: 'px',
    caption: 'Mobile layout collision tolerance across 375px and 390px viewports.',
  },
  {
    leading: '<60',
    suffix: 's',
    caption: 'From staging URL entry to exported standalone Playwright .spec.ts output.',
  },
] as const;

/**
 * Explicit 4-track stat row separated by 1px hairline rules with indigo leading numerals.
 */
export function StatsBand() {
  return (
    <div className="grid grid-cols-1 gap-px border border-forge-border bg-forge-border min-[560px]:grid-cols-2 min-[1000px]:grid-cols-4">
      {STAT_CELLS.map((cell) => (
        <div key={cell.caption} className="bg-forge-bg p-6">
          <div className="tabular-metrics font-display text-[clamp(2.2rem,5vw,3.4rem)] font-light leading-none tracking-[-0.04em]">
            <span className="text-[#6366F1]">{cell.leading}</span>
            <span className="text-forge-ink">{cell.suffix}</span>
          </div>
          <p className="mt-3 text-[12.5px] font-light leading-[1.55] text-forge-muted">
            {cell.caption}
          </p>
        </div>
      ))}
    </div>
  );
}
