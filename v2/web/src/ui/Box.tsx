import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

type SpaceToken = 'none' | 'xxsmall' | 'xsmall' | 'small' | 'medium' | 'large' | 'xlarge' | 'xxlarge';
type BgToken = 'transparent' | 'canvas' | 'surface' | 'subtle' | 'brand-soft';
type RadiusToken = 'none' | 'small' | 'medium' | 'large';

const spaceMap: Record<SpaceToken, string> = {
  none: '0px',
  xxsmall: 'var(--space-xxsmall)',
  xsmall: 'var(--space-xsmall)',
  small: 'var(--space-small)',
  medium: 'var(--space-medium)',
  large: 'var(--space-large)',
  xlarge: 'var(--space-xlarge)',
  xxlarge: 'var(--space-xxlarge)',
};

const bgMap: Record<BgToken, string> = {
  transparent: 'transparent',
  canvas: 'var(--stripe-canvas)',
  surface: 'var(--stripe-surface)',
  subtle: 'var(--stripe-surface-subtle)',
  'brand-soft': 'var(--stripe-brand-soft)',
};

const radiusMap: Record<RadiusToken, string> = {
  none: '0px',
  small: 'var(--radius-small)',
  medium: 'var(--radius-medium)',
  large: 'var(--radius-large)',
};

export interface BoxProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
  padding?: SpaceToken;
  paddingX?: SpaceToken;
  paddingY?: SpaceToken;
  background?: BgToken;
  keyline?: boolean;
  radius?: RadiusToken;
  stack?: 'x' | 'y';
  gap?: SpaceToken;
  align?: CSSProperties['alignItems'];
  justify?: CSSProperties['justifyContent'];
}

/**
 * Stripe-inspired Box primitive using token-based spacing, background, and keylines.
 */
export function Box({
  children,
  padding,
  paddingX,
  paddingY,
  background = 'transparent',
  keyline = false,
  radius = 'none',
  stack,
  gap,
  align,
  justify,
  style,
  ...rest
}: BoxProps) {
  const computedStyle: CSSProperties = {
    backgroundColor: bgMap[background],
    borderRadius: radiusMap[radius],
    border: keyline ? '1px solid var(--stripe-keyline)' : undefined,
    padding: padding ? spaceMap[padding] : undefined,
    paddingInline: paddingX ? spaceMap[paddingX] : undefined,
    paddingBlock: paddingY ? spaceMap[paddingY] : undefined,
    display: stack ? 'flex' : undefined,
    flexDirection: stack === 'x' ? 'row' : stack === 'y' ? 'column' : undefined,
    gap: gap ? spaceMap[gap] : undefined,
    alignItems: align,
    justifyContent: justify,
    ...style,
  };

  return (
    <div style={computedStyle} {...rest}>
      {children}
    </div>
  );
}
