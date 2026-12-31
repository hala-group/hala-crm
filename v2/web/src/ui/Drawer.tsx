import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Stripe-inspired slide-over detail drawer (RTL-aware, starts from inline-end).
 */
export function Drawer({ open, onClose, title, subtitle, children, footer }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="stripe-overlay" onClick={onClose} role="presentation">
      <aside
        className="stripe-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="stripe-drawer-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="stripe-module-title" style={{ fontSize: 16 }}>
              {title}
            </h2>
            {subtitle && <p className="stripe-module-subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="stripe-icon-close"
            onClick={onClose}
            aria-label="إغلاق"
            title="إغلاق"
          >
            <X size={18} />
          </button>
        </header>

        <div className="stripe-drawer-body">{children}</div>

        {footer && <footer className="stripe-drawer-footer">{footer}</footer>}
      </aside>
    </div>
  );
}
