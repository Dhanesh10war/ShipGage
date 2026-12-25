interface BrandMarkProps {
  className?: string;
  size?: number;
}

/**
 * Architectural calibrated G-gate and launch-verification needle mark for ShipGage.
 */
export function BrandMark({ className = 'h-5 w-5 shrink-0', size = 20 }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M20.8 8.4A9 9 0 1 0 24.6 18.8H19.6"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="butt"
        strokeLinejoin="miter"
        className="text-forge-ink"
      />
      <path
        d="M16 3.2V4.8M3.2 16H4.8M16 27.2V28.8"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="butt"
        className="text-forge-muted"
      />
      <path
        d="M12.2 15.8L15.2 18.8L24.2 9.4"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="butt"
        strokeLinejoin="miter"
        className="text-forge-accent"
      />
    </svg>
  );
}
