import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useDomains } from '../../../core/context/DomainContext';
import { formatMoney, matchesSearch, SEARCH_FROM } from '../../../core/utils/format';
import { lineOfService, lineTotal, servicesToAdd, validateLine, type LineDraft } from '../../../core/utils/order-wizard';
import { Button, SearchField, TextField } from '../../../ui';
import { ServiceInfoButton } from '../../domains/ServiceInfo';

/** The services of an order: which ones, for how long, how many and for how much. */
export function OrderLinesEditor({
  domainId,
  currency,
  lines,
  onChange,
  showErrors,
}: {
  domainId: string;
  currency: string;
  lines: LineDraft[];
  onChange: (lines: LineDraft[]) => void;
  showErrors: boolean;
}) {
  const { domains } = useDomains();
  const domain = domains.find(({ id }) => id === domainId);
  const available = servicesToAdd(domain, lines);
  const [query, setQuery] = useState('');
  const searches = (domain?.services.length ?? 0) > SEARCH_FROM;
  const found = searches ? available.filter(({ name }) => matchesSearch(name, query)) : available;
  const change = (index: number, values: Partial<LineDraft>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...values } : line)));

  return (
    <div className="order-lines">
      <div role="group" aria-label="إضافة خدمة" className="service-picker">
        <span className="stripe-field-label">خدمات {domain ? domain.name : 'المجال'}</span>
        {!domain ? (
          <span className="field-hint">اختر المجال أولاً لتظهر خدماته.</span>
        ) : domain.services.length === 0 ? (
          <span className="field-hint">لا توجد خدمات في هذا المجال بعد؛ يضيفها مدير النظام من الإعدادات.</span>
        ) : available.length === 0 ? (
          <span className="field-hint">أُضيفت كل خدمات المجال المتاحة.</span>
        ) : (
          <>
            {searches && <SearchField value={query} onChange={setQuery} placeholder="ابحث عن خدمة..." />}
            {found.length === 0 && <span className="field-hint">لا توجد خدمة متاحة بهذا الاسم.</span>}
            <div className="choice-chips">
              {found.map((service) => (
                <span key={service.id} className="service-choice">
                  <button
                    type="button"
                    className="choice-chip"
                    onClick={() => {
                      onChange([...lines, lineOfService(service, currency)]);
                      setQuery('');
                    }}
                  >
                    <Plus size={13} strokeWidth={2.5} aria-hidden="true" />
                    <span dir="auto">{service.name}</span>
                  </button>
                  <ServiceInfoButton serviceId={service.id} />
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      {lines.length === 0 && showErrors && (
        <span className="stripe-field-error" role="alert">
          اختر خدمة واحدة على الأقل.
        </span>
      )}

      {lines.map((line, index) => {
        const errors = showErrors ? validateLine(line) : {};
        return (
          <div key={line.id ?? line.serviceId} className="order-line-card" role="group" aria-label={line.name}>
            <div className="order-line-head">
              <span className="service-choice">
                <span dir="auto">{line.name}</span>
                <ServiceInfoButton serviceId={line.serviceId} withLabel />
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`حذف خدمة ${line.name}`}
                title="حذف الخدمة"
                onClick={() => onChange(lines.filter((_, i) => i !== index))}
              >
                <Trash2 size={14} />
              </Button>
            </div>
            <div className="order-line-fields">
              <TextField
                label={`السعر${currency ? ` (${currency})` : ''} *`}
                type="number"
                min={0}
                step="0.01"
                dir="ltr"
                value={line.price}
                onChange={(e) => change(index, { price: e.target.value })}
                error={errors.price}
              />
              <TextField
                label="الكمية *"
                type="number"
                min={1}
                step={1}
                dir="ltr"
                value={line.quantity}
                onChange={(e) => change(index, { quantity: e.target.value })}
                error={errors.quantity}
              />
              {line.recurring && (
                <TextField
                  label="المدة بالشهور *"
                  type="number"
                  min={1}
                  max={120}
                  dir="ltr"
                  value={line.durationMonths}
                  onChange={(e) => change(index, { durationMonths: e.target.value })}
                  error={errors.duration}
                />
              )}
              <div className="order-line-total">
                <span className="stripe-field-label">الإجمالي</span>
                <span className="tabular-nums" dir="ltr">
                  {formatMoney(lineTotal(line), false, currency)}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
