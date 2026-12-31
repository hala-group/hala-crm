import type { UserDomainAccess } from '../../core/api/domains.api';
import { useDomains } from '../../core/context/DomainContext';
import { Alert, Checkbox } from '../../ui';
import { AccountAccess, type AccessAccount } from './AccountAccess';

/** A user's domains, and the numbers inside each one. */
export function UserDomains({
  accounts,
  value,
  onChange,
}: {
  accounts: Array<AccessAccount & { domain_id: string }>;
  value: UserDomainAccess[];
  onChange: (value: UserDomainAccess[]) => void;
}) {
  const { domains } = useDomains();
  if (domains.length === 0) {
    return <span className="domain-muted">لا توجد مجالات بعد؛ أضفها من تبويب «المجالات» ثم اربط المستخدم بها.</span>;
  }

  const toggle = (domainId: string, checked: boolean) =>
    onChange(
      checked
        ? [...value, { domain_id: domainId, all_accounts: true, account_ids: [] }]
        : value.filter(({ domain_id }) => domain_id !== domainId),
    );

  return (
    <>
      <div className="domain-user-list">
        {domains.map(({ id, name, is_active }) => {
          const access = value.find(({ domain_id }) => domain_id === id);
          return (
            <div key={id} className="domain-user-row">
              <label className="settings-inline-checkbox">
                <Checkbox checked={Boolean(access)} onChange={(checked) => toggle(id, checked)} ariaLabel={name} />
                <span>
                  {name} {!is_active && <span className="domain-muted">متوقف</span>}
                </span>
              </label>
              {access && (
                <AccountAccess
                  // A number moved to another domain stays listed for those who follow its earlier conversations here.
                  accounts={accounts.filter(
                    (account) => account.domain_id === id || access.account_ids.includes(account.id),
                  )}
                  access={access}
                  onChange={(next) =>
                    onChange(value.map((item) => (item.domain_id === id ? { ...item, ...next } : item)))
                  }
                />
              )}
            </div>
          );
        })}
      </div>
      {value.length === 0 && (
        <Alert tone="warning">لن يرى المستخدم أي بيانات عمل حتى تختار له مجالاً.</Alert>
      )}
    </>
  );
}
