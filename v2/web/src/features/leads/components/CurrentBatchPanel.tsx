import { useState } from 'react';
import { MessageCircle, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { CurrentBatch } from '../../../core/api/lead-distributions.api';
import { formatArabicUnit, formatPhoneNumber } from '../../../core/utils/format';
import { Alert, Button, PageModule } from '../../../ui';
import { ServiceChips } from './ServiceChips';

const SHOWN_AT_FIRST = 6;

export interface CurrentBatchPanelProps {
  batch: CurrentBatch;
  onOpen: (leadId: string) => void;
  onRecord: (leadId: string) => void;
  onShowAllDomains: () => void;
}

/** The numbers that need feedback before more appear. Nothing is shown to users without a batch. */
export function CurrentBatchPanel({ batch, onOpen, onRecord, onShowAllDomains }: CurrentBatchPanelProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { leads, done, waiting, elsewhere, name, batch: number } = batch;
  const total = done + leads.length;
  const elsewhereNote = elsewhere > 0 && (
    <Alert tone="info">
      باقي من دفعتك {elsewhere} رقم في مجال آخر.{' '}
      <Button variant="ghost" size="sm" onClick={onShowAllDomains}>عرض كل المجالات</Button>
    </Alert>
  );
  if (!leads.length) return elsewhereNote ? <div className="batch-panel">{elsewhereNote}</div> : null;

  return (
    <div className="batch-panel">
      <PageModule title={`دفعتك الحالية (${number})`} subtitle={name ?? undefined}>
        <div className="batch-progress">
          <div
            className="order-progress-track"
            role="progressbar"
            aria-label="ما تم من الدفعة"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
          >
            <div className="order-progress-fill is-positive" style={{ width: `${(done / total) * 100}%` }} />
          </div>
          <span className="tabular-nums">
            تم {done} من {total} · {waiting > 0 ? `الدفعة التالية بعد ${formatArabicUnit('number', leads.length + elsewhere)}` : 'هذه آخر دفعة'}
          </span>
        </div>
        <ul className="batch-cards">
          {(isExpanded ? leads : leads.slice(0, SHOWN_AT_FIRST)).map((lead) => (
            <li key={lead.id} className="batch-card">
              <button type="button" className="batch-card-info" onClick={() => onOpen(lead.id)}>
                {lead.name !== lead.phone && <strong dir="auto">{lead.name}</strong>}
                <bdi dir="ltr" className="tabular-nums">{formatPhoneNumber(lead.phone)}</bdi>
                {lead.location && <span>{lead.location}</span>}
                <ServiceChips services={lead.services} />
                {lead.notesPreview && <span className="batch-card-note" dir="auto" title={lead.notesPreview}>{lead.notesPreview}</span>}
              </button>
              <div className="batch-card-actions">
                <a className="batch-card-icon" href={`tel:${lead.phone}`} title="اتصال" aria-label={`اتصال: ${lead.name}`}>
                  <Phone size={15} aria-hidden="true" />
                </a>
                <Link
                  className="batch-card-icon"
                  to={`/inbox?phone=${encodeURIComponent(lead.phone)}`}
                  title="واتساب"
                  aria-label={`واتساب: ${lead.name}`}
                >
                  <MessageCircle size={15} aria-hidden="true" />
                </Link>
                <Button size="sm" className="batch-card-result" onClick={() => onRecord(lead.id)} aria-label={`تسجيل نتيجة ${lead.name}`}>
                  النتيجة
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {leads.length > SHOWN_AT_FIRST && (
          <Button variant="ghost" size="sm" aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}>
            {isExpanded ? 'عرض أقل' : `عرض الباقي (${leads.length - SHOWN_AT_FIRST})`}
          </Button>
        )}
        {elsewhereNote}
      </PageModule>
    </div>
  );
}
