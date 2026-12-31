import { Check } from 'lucide-react';
import type { LeadServiceItem } from '../../../core/api/leads.api';

/** The services a lead wants or has ordered, for cards and rows. */
export function ServiceChips({ services, max = 2 }: { services: LeadServiceItem[]; max?: number }) {
  const wanted = services.filter(({ status }) => status !== 'not_interested');
  if (wanted.length === 0) return null;
  const more = wanted.length - max;
  return (
    <span className="service-chips" title={`الخدمات: ${wanted.map(({ name }) => name).join('، ')}`}>
      {wanted.slice(0, max).map(({ id, name, status }) => (
        <span className={`service-chip ${status === 'ordered' ? 'is-ordered' : ''}`} key={id}>
          <span dir="auto">{name}</span>
          {status === 'ordered' && <Check size={11} strokeWidth={2.5} aria-label="تم طلبها" />}
        </span>
      ))}
      {more > 0 && <span className="service-chip">+{more}</span>}
    </span>
  );
}
