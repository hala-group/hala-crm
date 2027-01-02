import { useState } from 'react';
import { Check } from 'lucide-react';
import { useDomains } from '../../../core/context/DomainContext';
import { matchesSearch, SEARCH_FROM } from '../../../core/utils/format';
import { selectableServices } from '../../../core/utils/leads';
import { SearchField } from '../../../ui';
import { ServiceInfoButton } from '../../domains/ServiceInfo';

export interface ServicePickerProps {
  domainId: string;
  value: string[];
  onChange: (ids: string[]) => void;
  /** Services the lead already has; they are offered even if they were stopped. */
  currentIds?: string[];
  hint?: string;
  required?: boolean;
}

/** The services of a domain, any number of which can be ticked. */
export function ServicePicker({ domainId, value, onChange, currentIds = [], hint, required = false }: ServicePickerProps) {
  const { domains } = useDomains();
  const [query, setQuery] = useState('');
  const domain = domains.find(({ id }) => id === domainId);
  if (!domain) return null;
  const services = selectableServices(domain.services, currentIds);
  const searches = services.length > SEARCH_FROM;
  const found = searches ? services.filter(({ name }) => matchesSearch(name, query)) : services;
  // What is ticked stays in sight during a search.
  const shown = services.filter((service) => value.includes(service.id) || found.includes(service));

  return (
    <div role="group" aria-label="الخدمات المهتم بها" className="service-picker">
      <span className="stripe-field-label">الخدمات المهتم بها{required && ' *'}</span>
      {services.length === 0 ? (
        <span className="field-hint">لا توجد خدمات في هذا المجال بعد؛ يضيفها مدير النظام من الإعدادات.</span>
      ) : (
        <>
          {searches && <SearchField value={query} onChange={setQuery} placeholder="ابحث عن خدمة..." />}
          {found.length === 0 && <span className="field-hint">لا توجد خدمة بهذا الاسم.</span>}
          <div className="choice-chips">
            {shown.map(({ id, name, is_active }) => {
              const checked = value.includes(id);
              return (
                <span key={id} className="service-choice">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    className={`choice-chip ${checked ? 'is-chosen' : ''}`}
                    onClick={() => onChange(checked ? value.filter((item) => item !== id) : [...value, id])}
                  >
                    {checked && <Check size={13} strokeWidth={2.5} aria-hidden="true" />}
                    <span dir="auto">{name}</span>
                    {!is_active && <span className="field-hint">(متوقفة)</span>}
                  </button>
                  <ServiceInfoButton serviceId={id} />
                </span>
              );
            })}
          </div>
        </>
      )}
      {hint && services.length > 0 && <span className="field-hint">{hint}</span>}
    </div>
  );
}
