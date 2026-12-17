import { forwardRef, type ButtonHTMLAttributes } from 'react';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { cx } from './cx';

type IconSize = 30 | 34 | 38;
type IconVariant = 'ghost' | 'grad';

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  label: string;
  icon: LucideIcon;
  size?: IconSize;
  variant?: IconVariant;
};

const SIZE: Record<IconSize, string> = {
  30: 'h-[30px] w-[30px]',
  34: 'h-[34px] w-[34px]',
  38: 'h-[38px] w-[38px]',
};

function iconClass(size: IconSize, variant: IconVariant, className?: string): string {
  const radius = variant === 'grad' ? 'rounded-[11px]' : size === 30 ? 'rounded-[9px]' : 'rounded-[10px]';
  return cx(
    'inline-flex shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--je-accent)] disabled:opacity-50',
    SIZE[size],
    radius,
    variant === 'grad' ? 'je-grad text-je-on-grad' : 'border border-je-hair text-je-muted',
    className,
  );
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon: Icon, size = 34, variant = 'ghost', type = 'button', className, ...rest },
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={iconClass(size, variant, className)}
    >
      <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
});

/** IconButton's look on a real link, for going to a page. */
export function IconLink({ label, icon: Icon, href, size = 34 }: { label: string; icon: LucideIcon; href: string; size?: IconSize }) {
  return (
    <Link href={href} aria-label={label} title={label} className={iconClass(size, 'ghost')}>
      <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
    </Link>
  );
}
