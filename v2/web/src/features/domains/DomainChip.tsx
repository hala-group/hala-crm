import { useDomains } from '../../core/context/DomainContext';

/** Domain of a record, shown only while records of several domains are listed together. */
export function DomainChip({ domainId }: { domainId?: string | null }) {
  const { hasSeveral, selectedId, nameOf } = useDomains();
  const name = hasSeveral && !selectedId ? nameOf(domainId) : '';
  if (!name) return null;
  return (
    <span className="domain-chip" title={`المجال: ${name}`}>
      {name}
    </span>
  );
}
