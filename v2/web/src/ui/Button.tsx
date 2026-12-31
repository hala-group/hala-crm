import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonType = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonType;
  htmlType?: 'button' | 'submit' | 'reset';
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  children?: ReactNode;
}

const sizeStyles: Record<ButtonSize, { height: string; paddingInline: string; fontSize: string }> = {
  sm: { height: '30px', paddingInline: '10px', fontSize: '12.5px' },
  md: { height: '36px', paddingInline: '14px', fontSize: '13.5px' },
  lg: { height: '42px', paddingInline: '18px', fontSize: '14px' },
};

const variantClasses: Record<ButtonType, string> = {
  primary: 'stripe-btn-primary',
  secondary: 'stripe-btn-secondary',
  ghost: 'stripe-btn-ghost',
  destructive: 'stripe-btn-destructive',
};

export function Button({
  variant = 'secondary',
  htmlType = 'button',
  size = 'md',
  fullWidth = false,
  loading = false,
  disabled,
  icon,
  children,
  className = '',
  style,
  ...rest
}: ButtonProps) {
  const s = sizeStyles[size];
  const isDisabled = disabled || loading;

  return (
    <button
      type={htmlType}
      disabled={isDisabled}
      className={`stripe-btn ${variantClasses[variant]} ${className}`}
      style={{
        height: s.height,
        paddingInline: s.paddingInline,
        fontSize: s.fontSize,
        width: fullWidth ? '100%' : undefined,
        ...style,
      }}
      {...rest}
    >
      {loading ? (
        <span className="stripe-spinner" aria-hidden="true" />
      ) : (
        icon && <span className="stripe-btn-icon">{icon}</span>
      )}
      {children && <span className="stripe-btn-label">{children}</span>}
    </button>
  );
}
