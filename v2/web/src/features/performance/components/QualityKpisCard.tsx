import type { QualityKpiItem } from '../../../core/api/performance.api';
import { PageModule } from '../../../ui';

export function QualityKpisCard({ kpis }: { kpis: QualityKpiItem[] }) {
  if (!kpis || kpis.length === 0) {
    return null;
  }

  return (
    <PageModule title="مؤشرات جودة الخدمة">
      <div className="perf-quality-grid">
        {kpis.map((item) => (
          <div key={item.title} className="perf-quality-tile">
            <span className="perf-quality-label">{item.title}</span>
            <span className="perf-quality-value tabular-nums" dir="ltr">
              {item.value}
            </span>
            <span
              className={`perf-quality-change ${
                item.changeType === 'success' ? 'is-positive' : 'is-info'
              }`}
            >
              {item.change}
            </span>
          </div>
        ))}
      </div>
    </PageModule>
  );
}
