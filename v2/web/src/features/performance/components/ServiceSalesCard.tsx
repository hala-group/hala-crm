import type { ServiceSales } from '../../../core/api/performance.api';
import { PageModule } from '../../../ui';

export function ServiceSalesCard({ services }: { services: ServiceSales[] }) {
  const sorted = [...services].sort((a, b) => b.revenue - a.revenue);

  return (
    <PageModule title="مبيعات الخدمات">
      {sorted.length === 0 ? (
        <div className="stripe-empty" style={{ paddingBlock: 20 }}>
          لا توجد خدمات مباعة في هذه الفترة
        </div>
      ) : (
        <div className="funnel-list">
          {sorted.map((item) => (
            <div key={item.serviceId} className="funnel-row">
              <div className="funnel-row-head">
                <span className="funnel-label" dir="auto">
                  {item.name}
                  {item.quantity > 1 && ` × ${item.quantity}`}
                </span>
                <span className="funnel-stat tabular-nums" dir="ltr">
                  <strong style={{ color: 'var(--stripe-ink)' }}>{item.revenueFormatted}</strong>
                  {' · '}
                  {item.percentageFormatted}
                </span>
              </div>
              <div className="funnel-track">
                <div
                  className="funnel-fill"
                  style={{
                    width: `${Math.max(0, Math.min(100, item.percentage))}%`,
                    backgroundColor: 'var(--stripe-brand)',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </PageModule>
  );
}
