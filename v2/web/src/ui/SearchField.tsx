import { Search, X } from 'lucide-react';

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}

export function SearchField({
  value,
  onChange,
  placeholder = 'بحث...',
  className = '',
  ariaLabel,
}: SearchFieldProps) {
  return (
    <div className={`stripe-input-wrap stripe-toolbar-search ${className}`}>
      <span className="stripe-input-prefix">
        <Search size={14} />
      </span>
      <input
        type="text"
        className="stripe-input"
        style={{ fontSize: 13 }}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          className="stripe-clear-btn"
          aria-label="مسح البحث"
          title="مسح البحث"
          onClick={() => onChange('')}
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}
