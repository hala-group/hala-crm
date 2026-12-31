import type { CSSProperties } from 'react';

export interface DividerProps {
  marginY?: 'none' | 'xsmall' | 'small' | 'medium' | 'large';
  style?: CSSProperties;
}

const marginMap = {
  none: '0px',
  xsmall: 'var(--space-xsmall)',
  small: 'var(--space-small)',
  medium: 'var(--space-medium)',
  large: 'var(--space-large)',
};

export function Divider({ marginY = 'none', style }: DividerProps) {
  return (
    <hr
      style={{
        border: 0,
        borderTop: '1px solid var(--stripe-keyline)',
        marginBlock: marginMap[marginY],
        marginInline: 0,
        width: '100%',
        ...style,
      }}
    />
  );
}
