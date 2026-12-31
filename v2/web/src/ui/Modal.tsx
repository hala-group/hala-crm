import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** `wide` has room for a table. */
  size?: 'default' | 'wide';
}

/**
 * Stripe-inspired centered modal dialog.
 */
export function Modal({ open, onClose, title, subtitle, children, footer, size = 'default' }: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Of windows above each other, only the last one closes.
      const overlays = document.querySelectorAll('.stripe-overlay-center');
      if (e.key === 'Escape' && overlays[overlays.length - 1] === overlayRef.current) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div ref={overlayRef} className="stripe-overlay stripe-overlay-center" onClick={onClose} role="presentation">
      <div
        className={`stripe-modal ${size === 'wide' ? 'stripe-modal-wide' : ''}`}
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

        <div className="stripe-modal-body">{children}</div>

        {footer && <footer className="stripe-drawer-footer">{footer}</footer>}
      </div>
    </div>
  );
}
