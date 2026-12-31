import { useEffect, useState } from 'react';
import { apiErrorMessage } from '../../core/api/client';
import { searchEmailCustomers, type EmailCustomer } from '../../core/api/emails.api';
import { formatPhoneNumber } from '../../core/utils/format';
import { isHiddenNumber } from '../../core/utils/whatsapp';
import { Alert, SearchField } from '../../ui';

/** Finds one customer. `offers` are shown until the user searches. */
export function CustomerPicker({ offers = [], chosen, onChoose }: {
  offers?: { title: string; customers: EmailCustomer[] }[];
  chosen: EmailCustomer | null;
  onChoose: (customer: EmailCustomer) => void;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<EmailCustomer[] | null>(null);
  const [error, setError] = useState('');
  const isSearching = query.trim().length >= 2;

  useEffect(() => {
    const text = query.trim();
    setFound(null);
    setError('');
    if (text.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchEmailCustomers(text)
        .then((customers) => !cancelled && setFound(customers))
        .catch((err) => !cancelled && setError(apiErrorMessage(err, 'تعذر البحث عن العملاء.')));
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const groups = isSearching ? [{ title: 'نتائج البحث', customers: found ?? [] }] : offers;
  return (
    <>
      <SearchField value={query} onChange={setQuery} placeholder="ابحث بالاسم أو الهاتف أو البريد" />
      {error && <Alert tone="critical">{error}</Alert>}
      {groups.filter(({ customers }) => customers.length > 0).map(({ title, customers }) => (
        <fieldset key={title} className="email-options">
          <legend>{title}</legend>
          {customers.map((customer) => (
            <label key={customer.id} className={chosen?.id === customer.id ? 'is-selected' : ''}>
              <input type="radio" name="customer" checked={chosen?.id === customer.id} onChange={() => onChoose(customer)} />
              <span>
                <strong>{customer.name}</strong>
                <small className="directory-hint">
                  <bdi dir="ltr">
                    {[isHiddenNumber(customer.phone) ? '' : formatPhoneNumber(customer.phone), customer.email].filter(Boolean).join(' · ')}
                  </bdi>
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      ))}
      {isSearching && found?.length === 0 && <p className="directory-hint">لا يوجد عميل بهذه البيانات.</p>}
    </>
  );
}
