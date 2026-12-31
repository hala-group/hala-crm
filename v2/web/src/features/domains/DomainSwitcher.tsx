import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Layers } from 'lucide-react';
import { useDomains } from '../../core/context/DomainContext';
import { DomainImage } from './DomainImage';

/** Choice of domain in the top bar. Hidden for a user with one domain. */
export function DomainSwitcher() {
  const { domains, hasSeveral, selected, selectedId, select } = useDomains();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!hasSeveral) return null;

  const label = selected?.name || 'كل مجالاتي';
  const choose = (id: string | null) => {
    setOpen(false);
    select(id);
  };

  return (
    <div className="domain-switcher" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="domain-switcher-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`المجال: ${label}`}
        title={`المجال: ${label}`}
        onClick={() => setOpen((v) => !v)}
      >
        {selected ? <DomainImage domain={selected} size={20} /> : <Layers size={17} aria-hidden="true" />}
        <span className="domain-switcher-label">{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div className="dropdown-menu domain-switcher-menu" role="listbox" aria-label="المجالات">
          <button
            type="button"
            role="option"
            aria-selected={!selectedId}
            className="dropdown-item"
            onClick={() => choose(null)}
          >
            <Layers size={18} aria-hidden="true" />
            <span className="domain-switcher-name">كل مجالاتي</span>
            {!selectedId && <Check size={15} aria-hidden="true" />}
          </button>
          {domains.map((domain) => (
            <button
              key={domain.id}
              type="button"
              role="option"
              aria-selected={domain.id === selectedId}
              className="dropdown-item"
              onClick={() => choose(domain.id)}
            >
              <DomainImage domain={domain} size={20} />
              <span className="domain-switcher-name">{domain.name}</span>
              {!domain.is_active && <span className="domain-muted">متوقف</span>}
              {domain.id === selectedId && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
