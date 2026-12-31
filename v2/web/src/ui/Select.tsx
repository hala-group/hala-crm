import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { matchesSearch } from '../core/utils/format';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  description?: string;
  error?: string;
  id?: string;
}

export function Select({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  placeholder = 'اختر...',
  searchable = false,
  searchPlaceholder = 'بحث...',
  disabled = false,
  description,
  error,
  id,
}: SelectProps) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number; openUp: boolean }>({
    top: 0,
    left: 0,
    width: 240,
    openUp: false,
  });

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    if (!searchable || !query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter((o) => matchesSearch(o.label, q) || o.value.toLowerCase().includes(q));
  }, [options, searchable, query]);

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    // The list is up to 220px high, and the search field above it 37px.
    const height = searchable ? 270 : 230;
    const openUp = spaceBelow < height && rect.top > height;
    setMenuPos({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left: rect.left,
      width: rect.width,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setQuery('');
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    const handleScrollOrResize = () => updatePosition();

    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open]);

  return (
    <div className="stripe-field">
      {label && (
        <label htmlFor={controlId} className="stripe-field-label">
          {label}
        </label>
      )}

      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={!label ? ariaLabel : undefined}
        className={`stripe-custom-trigger ${open ? 'is-open' : ''} ${error ? 'has-error' : ''}`}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
          if (open) setQuery('');
        }}
      >
        <span
          className="stripe-custom-trigger-text"
          style={!selectedOption ? { color: 'var(--stripe-ink-placeholder)' } : undefined}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          size={15}
          style={{
            color: 'var(--stripe-ink-muted)',
            flexShrink: 0,
            transform: open ? 'rotate(180deg)' : undefined,
            transition: 'transform 140ms ease',
          }}
        />
      </button>

      {error ? (
        <span className="stripe-field-error">{error}</span>
      ) : (
        description && <span className="stripe-field-desc">{description}</span>
      )}

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="stripe-dropdown-menu"
            role="listbox"
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              transform: menuPos.openUp ? 'translateY(-100%)' : undefined,
            }}
          >
            {searchable && (
              <div className="stripe-dropdown-search">
                <Search size={13} style={{ color: 'var(--stripe-ink-muted)', flexShrink: 0 }} />
                <input
                  type="text"
                  autoFocus
                  className="stripe-dropdown-search-input"
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            )}

            <div className="stripe-dropdown-list">
              {filteredOptions.length === 0 ? (
                <div className="stripe-dropdown-empty">لا توجد نتائج</div>
              ) : (
                filteredOptions.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`stripe-dropdown-option ${isSelected ? 'selected' : ''}`}
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery('');
                      }}
                    >
                      <span className="stripe-dropdown-option-label">{opt.label}</span>
                      {isSelected && <Check size={14} style={{ color: 'var(--stripe-brand)', flexShrink: 0 }} />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
