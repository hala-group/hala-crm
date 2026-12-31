import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { Button } from './Button';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface ActionMenuProps {
  label?: string;
  variant?: 'secondary' | 'ghost';
  size?: 'sm' | 'md';
  icon?: ReactNode;
  iconOnly?: boolean;
  triggerClassName?: string;
  suppressNativeTitle?: boolean;
  ariaLabel?: string;
  title?: string;
  badge?: number;
  items: ActionMenuItem[];
}

export function ActionMenu({
  label = 'إجراءات',
  variant,
  size = 'sm',
  icon,
  iconOnly = false,
  triggerClassName = '',
  suppressNativeTitle = false,
  ariaLabel,
  title,
  badge,
  items,
}: ActionMenuProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 196,
  });

  const updatePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = 204;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    setPos({
      top: rect.bottom + 6,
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
    <div
      ref={triggerRef}
      style={{ display: 'inline-flex' }}
      onClick={(e) => e.stopPropagation()}
    >
      <Button
        variant={variant ?? (iconOnly ? 'ghost' : 'secondary')}
        size={size}
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel || (iconOnly ? label : undefined)}
        title={suppressNativeTitle ? undefined : title || (iconOnly ? label : undefined)}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((p) => !p);
        }}
      >
        {iconOnly ? (
          icon
        ) : (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {icon && <span style={{ display: 'inline-flex', alignItems: 'center' }}>{icon}</span>}
            <span>{label}</span>
            {badge && badge > 0 ? (
              <span className="action-menu-badge tabular-nums">{badge}</span>
            ) : null}
            <ChevronDown
              size={14}
              style={{
                color: 'var(--stripe-ink-muted)',
                transform: open ? 'rotate(180deg)' : undefined,
                transition: 'transform 140ms ease',
              }}
            />
          </span>
        )}
      </Button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="stripe-dropdown-menu"
            role="menu"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
              padding: 4,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                className={`stripe-dropdown-option ${item.danger ? 'is-danger' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  item.onSelect();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {item.icon && (
                    <span
                      style={{
                        color: item.danger ? 'var(--stripe-critical-dot)' : 'var(--stripe-ink-muted)',
                        display: 'inline-flex',
                      }}
                    >
                      {item.icon}
                    </span>
                  )}
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="action-menu-badge tabular-nums">{item.badge}</span>
                )}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
