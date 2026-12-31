import type { ReactNode } from 'react';

export interface PageModuleProps {
  title?: string;
  subtitle?: string;
  headerAction?: ReactNode;
  footer?: ReactNode;
  noPadding?: boolean;
  children: ReactNode;
}

/**
 * Stripe OverviewPage-inspired card container.
 * Clean white surface, 1px keyline border, subtle shadow, structured header & footer.
 */
export function PageModule({
  title,
  subtitle,
  headerAction,
  footer,
  noPadding = false,
  children,
}: PageModuleProps) {
  const hasHeader = Boolean(title || headerAction);

  return (
    <section className="stripe-module">
      {hasHeader && (
        <header className="stripe-module-header">
          {(title || subtitle) && (
            <div>
              {title && <h2 className="stripe-module-title">{title}</h2>}
              {subtitle && <p className="stripe-module-subtitle">{subtitle}</p>}
            </div>
          )}
          {headerAction && (
            <div className={!title && !subtitle ? 'stripe-module-toolbar-full' : undefined}>
              {headerAction}
            </div>
          )}
        </header>
      )}
      <div className={noPadding ? '' : 'stripe-module-body'}>{children}</div>
      {footer && <footer className="stripe-module-footer">{footer}</footer>}
    </section>
  );
}
