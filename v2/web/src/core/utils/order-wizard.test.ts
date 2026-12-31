import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { DomainService } from '../api/domains.api';
import { DEFAULT_COMPANY, setCompany } from './company.ts';
import {
  countriesFrom,
  flagOf,
  lineIsValid,
  lineOfService,
  lineToDto,
  lineTotal,
  normalizePhoneForSubmit,
  servicesToAdd,
  splitPhoneWithCountry,
  validateLine,
  validateWizardCustomer,
} from './order-wizard.ts';

const service = {
  id: 's1',
  name: 'استضافة',
  type: 'recurring',
  duration_months: 12,
  default_price: 1500,
  currency: 'EGP',
  is_active: true,
} as DomainService;

describe('order form', () => {
  afterEach(() => setCompany(DEFAULT_COMPANY));

  it('stores numbers with their country code, however they were typed', () => {
    for (const typed of ['01001234567', '1001234567', '201001234567', '+20 100 123 4567', '00201001234567', '٠١٠٠١٢٣٤٥٦٧'])
      assert.equal(normalizePhoneForSubmit('EG', typed), '+201001234567', typed);
    for (const typed of ['05321234567', '5321234567', '905321234567'])
      assert.equal(normalizePhoneForSubmit('TR', typed), '+905321234567', typed);
    assert.equal(normalizePhoneForSubmit('SA', '0501234567'), '+966501234567');
    // A local number that begins like its own country code stays whole.
    assert.equal(normalizePhoneForSubmit('KW', '96512345'), '+96596512345');
  });

  it('splits a stored number back', () => {
    assert.deepEqual(splitPhoneWithCountry('+966501234567'), { country: 'SA', nationalNumber: '501234567' });
    assert.deepEqual(splitPhoneWithCountry('05321234567'), { country: 'TR', nationalNumber: '5321234567' });
    assert.deepEqual(splitPhoneWithCountry(null), { country: 'TR', nationalNumber: '' });
    setCompany({ ...DEFAULT_COMPANY, country: 'CA' });
    assert.equal(splitPhoneWithCountry('+14165550100').country, 'CA');
    assert.equal(splitPhoneWithCountry(null).country, 'CA');
  });

  it('lists the country of the company first', () => {
    const countries = countriesFrom('SA');
    assert.equal(countries[0].code, 'SA');
    assert.equal(countries.filter(({ code }) => code === 'SA').length, 1);
    assert.equal(flagOf(countries[0]), '🇸🇦');
  });

  it('checks the customer', () => {
    const good = { fullName: 'سارة', country: 'EG', phoneInput: '01001234567', email: '' };
    assert.deepEqual(Object.values(validateWizardCustomer(good)).filter(Boolean), []);
    const bad = validateWizardCustomer({ fullName: ' ', country: 'EG', phoneInput: '12', email: 'x@' });
    assert.ok(bad.fullName && bad.phone && bad.email);
  });

  it('takes the name, price and duration of a service from the settings', () => {
    const line = lineOfService(service, 'EGP');
    assert.deepEqual([line.name, line.price, line.durationMonths, line.quantity], ['استضافة', '1500', '12', '1']);
    assert.equal(lineOfService(service, 'USD').price, '');
    assert.equal(lineOfService({ ...service, default_price: null }, 'EGP').price, '');
    assert.equal(lineOfService({ ...service, default_price: 0 }, 'EGP').price, '0');
  });

  it('checks and totals the services', () => {
    const line = lineOfService(service, 'EGP');
    assert.equal(lineIsValid(line), true);
    assert.equal(lineTotal({ price: '0.1', quantity: '3' }), 0.3);
    assert.ok(validateLine({ ...line, price: '' }).price);
    assert.ok(validateLine({ ...line, price: '1.005' }).price);
    assert.ok(validateLine({ ...line, quantity: '1.5' }).quantity);
    assert.ok(validateLine({ ...line, durationMonths: '0' }).duration);
    assert.equal(lineIsValid({ ...line, recurring: false, durationMonths: '' }), true);
  });

  it('sends a duration for recurring services only', () => {
    const line = lineOfService(service, 'EGP');
    assert.deepEqual(lineToDto(line), { service_id: 's1', unit_price: 1500, quantity: 1, duration_months: 12 });
    assert.deepEqual(lineToDto({ ...line, id: 'i1', recurring: false }), { id: 'i1', service_id: 's1', unit_price: 1500, quantity: 1 });
  });

  it('offers only services in use that the order does not have', () => {
    const services = [service, { ...service, id: 's2' }, { ...service, id: 's3', is_active: false }];
    assert.deepEqual(servicesToAdd({ services }, [lineOfService(service, 'EGP')]).map(({ id }) => id), ['s2']);
    assert.deepEqual(servicesToAdd(undefined, []), []);
  });
});
