import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  description?: string;
  error?: string;
  prefixIcon?: ReactNode;
  suffixAction?: ReactNode;
}

export function TextField({
  label,
  description,
  error,
  prefixIcon,
  suffixAction,
  id,
  className = '',
  style,
  ...rest
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id || generatedId;

  return (
    <div className={`stripe-field ${className}`} style={style}>
      <label htmlFor={inputId} className="stripe-field-label">
        {label}
      </label>

      <div className={`stripe-input-wrap ${error ? 'has-error' : ''}`}>
        {prefixIcon && <span className="stripe-input-prefix">{prefixIcon}</span>}
        <input
          id={inputId}
          className="stripe-input"
          aria-invalid={!!error}
          {...rest}
        />
        {suffixAction && <span className="stripe-input-suffix">{suffixAction}</span>}
      </div>

      {error ? (
        <span className="stripe-field-error">{error}</span>
      ) : description ? (
        <span className="stripe-field-desc">{description}</span>
      ) : null}
    </div>
  );
}
