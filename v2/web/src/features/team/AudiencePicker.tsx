import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useDomains } from '../../core/context/DomainContext';
import { audienceFrom, audienceLabels, audienceOptions, EVERYONE, keysOf, type Audience, type AudienceOption } from '../../core/utils/audience';
import { Select } from '../../ui';

/** For administrators: everyone, roles, domains and employees. */
export function useAudienceOptions(isAdmin = true): AudienceOption[] {
  const { domains } = useDomains();
  const [users, setUsers] = useState<TeamUser[]>([]);
  useEffect(() => {
    if (isAdmin) getUsers().then(setUsers).catch(() => setUsers([]));
  }, [isAdmin]);
  return useMemo(() => audienceOptions(domains, users), [domains, users]);
}

export function AudiencePicker({ label, value, options, onChange }: {
  label: string; value: Audience; options: AudienceOption[]; onChange: (value: Audience) => void;
}) {
  const keys = keysOf(value);
  const labels = audienceLabels(value, options);
  const free = options.filter((option) => !keys.includes(option.value));
  return (
    <div className="audience-picker" role="group" aria-label={label}>
      {!value.everyone && (
        <Select label={label} searchable value="" placeholder="أضف موظفاً أو دوراً أو مجالاً..." options={free}
          onChange={(key) => onChange(audienceFrom(key === EVERYONE.value ? [key] : [...keys, key]))} />
      )}
      {value.everyone && <span className="stripe-field-label">{label}</span>}
      {keys.length > 0 && (
        <div className="audience-chosen">
          {keys.map((key, index) => (
            <span key={key} className="audience-chip">
              <bdi>{labels[index]}</bdi>
              <button type="button" aria-label={`إزالة ${labels[index]}`} onClick={() => onChange(audienceFrom(keys.filter((other) => other !== key)))}>
                <X size={13} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
