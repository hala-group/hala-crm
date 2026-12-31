import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

type SpaceToken = 'none' | 'xxsmall' | 'xsmall' | 'small' | 'medium' | 'large' | 'xlarge';

const spaceMap: Record<SpaceToken, string> = {
  none: '0px',
  xxsmall: 'var(--space-xxsmall)',
  xsmall: 'var(--space-xsmall)',
  small: 'var(--space-small)',
  medium: 'var(--space-medium)',
  large: 'var(--space-large)',
  xlarge: 'var(--space-xlarge)',
};

export interface InlineProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  gap?: SpaceToken;
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
  wrap?: boolean;
}

/**
 * Stripe-inspired Inline horizontal layout helper.
 */
export function Inline({
  children,
  gap = 'xsmall',
  align = 'center',
  justify = 'flex-start',
  wrap = false,
  style,
  ...rest
}: InlineProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: align,
        justifyContent: justify,
        flexWrap: wrap ? 'wrap' : 'nowrap',
        gap: spaceMap[gap],
        ...style,
      }}
      {...rest}
    >
      {children}
    </div>
  );
}
