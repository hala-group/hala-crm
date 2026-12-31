import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useCompany } from '../../../core/context/CompanyContext';
import { findCountry } from '../../../core/utils/countries';
import { countriesFrom, flagOf } from '../../../core/utils/order-wizard';

export interface WizardPhoneFieldProps {
  label: string;
  /** Two-letter code. */
  country: string;
  value: string;
  onCountryChange: (code: string) => void;
  onValueChange: (val: string) => void;
  onBlur?: () => void;
  error?: string;
}

export function WizardPhoneField({
  label,
  country,
  value,
  onCountryChange,
  onValueChange,
  onBlur,
  error,
}: WizardPhoneFieldProps) {
  const inputId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 240,
  });

  const home = useCompany().country;
  const countries = useMemo(() => countriesFrom(home), [home]);
  const selected = findCountry(country) ?? countries[0];

  const updatePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = 248;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    setPos({
      top: rect.bottom + 4,
      left,
      width,
    });
  };

  useLayoutEffect(() => {
    if (open) updatePos();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open]);

  return (
    <div className="stripe-field">
      <label htmlFor={inputId} className="stripe-field-label">
        {label}
      </label>

      <div className={`wizard-phone-wrap ${error ? 'has-error' : ''}`}>
        <button
          ref={triggerRef}
          type="button"
          className="wizard-phone-country-btn"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="اختيار الدولة"
          title="اختيار الدولة"
          onClick={() => setOpen((p) => !p)}
        >
          <span className="wizard-phone-flag" aria-hidden="true">
            {flagOf(selected)}
          </span>
          <span className="orders-ltr-isolate tabular-nums" dir="ltr">
            +{selected.dial}
          </span>
          <ChevronDown size={13} style={{ color: 'var(--stripe-ink-muted)' }} />
        </button>

        <span className="wizard-phone-sep" aria-hidden="true" />

        <input
          id={inputId}
          type="tel"
          inputMode="tel"
          dir="ltr"
          className="stripe-input wizard-phone-input tabular-nums"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          onBlur={onBlur}
        />
      </div>

      {error && <span className="stripe-field-error">{error}</span>}

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="stripe-dropdown-menu"
            role="listbox"
            aria-label="الدول"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              maxHeight: 260,
              overflowY: 'auto',
              padding: 4,
            }}
          >
            {countries.map((opt) => {
              const active = opt.code === selected.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`stripe-dropdown-option ${active ? 'selected' : ''}`}
                  onClick={() => {
                    onCountryChange(opt.code);
                    setOpen(false);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span aria-hidden="true">{flagOf(opt)}</span>
                    <span>
                      {opt.name} <span dir="ltr">(+{opt.dial})</span>
                    </span>
                  </span>
                  {active && <Check size={14} style={{ color: 'var(--stripe-brand)' }} />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
