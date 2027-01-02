import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, Copy, ExternalLink, Info } from 'lucide-react';
import type { DomainService } from '../../core/api/domains.api';
import { useDomains } from '../../core/context/DomainContext';
import { matchesSearch, SEARCH_FROM } from '../../core/utils/format';
import { hasServiceInfo, serviceMessage } from '../../core/utils/services';
import { Button, Modal, SearchField } from '../../ui';

/** The explanation and the link. `onInsert`: puts them into a message. */
function ServiceInfoModal({ service, onClose, onInsert }: {
  service: DomainService; onClose: () => void; onInsert?: (text: string) => void;
}) {
  const [copy, setCopy] = useState<'done' | 'failed' | null>(null);
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(serviceMessage(service));
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  };
  // Opened from inside chips and forms, whose styles and clicks are not meant for it.
  return createPortal(
    <Modal
      open
      onClose={onClose}
      title={service.name}
      subtitle="شرح الخدمة"
      footer={
        <>
          <Button variant="secondary" icon={<Copy size={14} />} onClick={() => void copyAll()}>
            {copy === 'done' ? 'تم النسخ' : copy === 'failed' ? 'تعذر النسخ' : 'نسخ'}
          </Button>
          {onInsert && <Button variant="primary" onClick={() => onInsert(serviceMessage(service))}>إدراج في الرسالة</Button>}
        </>
      }
    >
      <div className="service-info">
        {service.description && <p dir="auto">{service.description}</p>}
        {service.link && (
          <a href={service.link} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} aria-hidden="true" />
            <bdi dir="ltr">{service.link}</bdi>
          </a>
        )}
      </div>
    </Modal>,
    document.body,
  );
}

/** Opens the explanation of a service. Shows nothing when there is none. */
export function ServiceInfoButton({ serviceId, withLabel = false }: { serviceId: string; withLabel?: boolean }) {
  const { domains } = useDomains();
  const [open, setOpen] = useState(false);
  const service = domains.flatMap(({ services }) => services).find(({ id }) => id === serviceId);
  if (!service || !hasServiceInfo(service)) return null;
  return (
    <>
      <button
        type="button"
        className="service-info-btn"
        title="شرح الخدمة"
        aria-label={`شرح خدمة ${service.name}`}
        onClick={() => setOpen(true)}
      >
        <Info size={15} aria-hidden="true" />
        {withLabel && 'شرح الخدمة'}
      </button>
      {open && <ServiceInfoModal service={service} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The services of a domain that can be explained to the customer of a conversation. */
export function useExplainedServices(domainId?: string | null): DomainService[] {
  const { domains } = useDomains();
  return domains.find(({ id }) => id === domainId)?.services.filter((service) => service.is_active && hasServiceInfo(service)) ?? [];
}

export function ServiceMessageModal({ services, onClose, onInsert }: {
  services: DomainService[]; onClose: () => void; onInsert: (text: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<DomainService | null>(null);
  const found = services.filter(({ name }) => matchesSearch(name, query));
  return (
    <>
      <Modal open onClose={onClose} title="شرح خدمة للعميل" subtitle="اختر الخدمة لتقرأ شرحها وتدرجه في الرسالة">
        <div className="service-info-list">
          {services.length > SEARCH_FROM && <SearchField value={query} onChange={setQuery} placeholder="ابحث عن خدمة..." />}
          {found.length === 0 && <span className="field-hint">لا توجد خدمة بهذا الاسم.</span>}
          {found.map((service) => (
            <button key={service.id} type="button" onClick={() => setChosen(service)}>
              <span dir="auto">{service.name}</span>
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
          ))}
        </div>
      </Modal>
      {chosen && <ServiceInfoModal service={chosen} onClose={() => setChosen(null)} onInsert={onInsert} />}
    </>
  );
}
