import type { ReactNode } from 'react';

export type BadgeTone =
  | 'positive'
  | 'warning'
  | 'critical'
  | 'critical-solid'
  | 'info'
  | 'neutral';

export interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  icon?: ReactNode;
  title?: string;
  children: ReactNode;
}

/**
 * Stripe-inspired read-only status Badge.
 */
export function Badge({
  tone = 'neutral',
  dot = true,
  icon,
  title,
  children,
}: BadgeProps) {
  return (
    <span className={`stripe-badge stripe-badge-${tone}`} title={title}>
      {icon ? (
        <span className="stripe-badge-icon" aria-hidden="true">
          {icon}
        </span>
      ) : (
        dot && <span className="stripe-badge-dot" aria-hidden="true" />
      )}
      <span>{children}</span>
    </span>
  );
}
