import { forwardRef, useId, type TextareaHTMLAttributes } from 'react';

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  description?: string;
  error?: string;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, description, error, id, className = '', style, ...rest },
  ref,
) {
  const generatedId = useId();
  const inputId = id || generatedId;

  return (
    <div className={`stripe-field ${className}`} style={style}>
      {label && (
        <label htmlFor={inputId} className="stripe-field-label">
          {label}
        </label>
      )}
      <textarea
        ref={ref}
        id={inputId}
        className={`stripe-custom-textarea ${error ? 'has-error' : ''}`}
        aria-invalid={!!error}
        {...rest}
      />
      {error ? (
        <span className="stripe-field-error">{error}</span>
      ) : description ? (
        <span className="stripe-field-desc">{description}</span>
      ) : null}
    </div>
  );
});
