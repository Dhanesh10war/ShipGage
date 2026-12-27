import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type UiButtonVariant = 'primary' | 'secondary' | 'ghost' | 'icon';
export type UiButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: UiButtonVariant;
  size?: UiButtonSize;
  loading?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<UiButtonVariant, string> = {
  primary:
    'border border-transparent bg-forge-accent text-white hover:brightness-110 disabled:opacity-50',
  secondary:
    'border border-forge-border bg-forge-surface text-forge-ink hover:border-forge-accent hover:bg-forge-elevated disabled:opacity-50',
  ghost:
    'border border-transparent bg-transparent text-forge-muted hover:bg-forge-elevated hover:text-forge-ink disabled:opacity-50',
  icon: 'border border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink disabled:opacity-50',
};

const SIZE_CLASSES: Record<UiButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-10 px-4 text-xs sm:text-sm',
  lg: 'h-11 px-6 text-sm',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    disabled,
    className = '',
    children,
    ...rest
  },
  ref
) {
  const isDisabled = Boolean(disabled || loading);
  const dimensionClass =
    variant === 'icon'
      ? size === 'sm'
        ? 'h-8 w-8 p-0'
        : size === 'lg'
          ? 'h-11 w-11 p-0'
          : 'h-9 w-9 p-0'
      : SIZE_CLASSES[size];

  return (
    <button
      ref={ref}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`btn-press inline-flex items-center justify-center gap-2 rounded-[3px] font-medium transition-colors disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${dimensionClass} ${className}`}
      {...rest}
    >
      {loading && (
        <Loader2
          className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
      )}
      {children}
    </button>
  );
});
