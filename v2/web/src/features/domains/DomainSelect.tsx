import { useDomains } from '../../core/context/DomainContext';
import { Select } from '../../ui';

/** Domain of a new record. Hidden when there is nothing to choose. */
export function DomainSelect({
  value,
  onChange,
  showError = false,
  label = 'المجال *',
  noneLabel,
}: {
  value: string;
  onChange: (id: string) => void;
  showError?: boolean;
  label?: string;
  /** What choosing no domain means, where that is allowed. */
  noneLabel?: string;
}) {
  const { active } = useDomains();
  if (active.length < 2) return null;
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      placeholder="اختر المجال..."
      options={[
        ...(noneLabel ? [{ value: '', label: noneLabel }] : []),
        ...active.map(({ id, name }) => ({ value: id, label: name })),
      ]}
      searchable={active.length > 8}
      error={showError && !value ? 'يرجى اختيار المجال' : undefined}
    />
  );
}
