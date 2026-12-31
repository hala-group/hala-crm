import type { NumberAccess } from '../../core/api/domains.api';
import { Checkbox } from '../../ui';

export interface AccessAccount {
  id: string;
  name: string;
  phone_number: string | null;
}

/** WhatsApp numbers a user may work with inside one domain. */
export function AccountAccess({
  accounts,
  access,
  disabled = false,
  onChange,
}: {
  accounts: AccessAccount[];
  access: NumberAccess;
  disabled?: boolean;
  onChange: (access: NumberAccess) => void;
}) {
  const { all_accounts, account_ids } = access;
  return (
    <div className="domain-access">
      <label className="settings-inline-checkbox">
        <Checkbox
          checked={all_accounts}
          disabled={disabled}
          onChange={(checked) => onChange({ all_accounts: checked, account_ids })}
          ariaLabel="كل الأرقام، وما يضاف لاحقاً"
        />
        <span>كل الأرقام، وما يضاف لاحقاً</span>
      </label>
      {!all_accounts && accounts.length === 0 && (
        <span className="domain-muted">لا توجد أرقام في هذا المجال بعد</span>
      )}
      {!all_accounts &&
        accounts.map(({ id, name, phone_number }) => (
          <label key={id} className="settings-inline-checkbox">
            <Checkbox
              checked={account_ids.includes(id)}
              disabled={disabled}
              onChange={(checked) =>
                onChange({
                  all_accounts,
                  account_ids: checked ? [...account_ids, id] : account_ids.filter((other) => other !== id),
                })
              }
              ariaLabel={`${name} ${phone_number ?? ''}`}
            />
            <span>
              {name}{' '}
              <span className="domain-muted" dir="ltr">
                {phone_number}
              </span>
            </span>
          </label>
        ))}
    </div>
  );
}
