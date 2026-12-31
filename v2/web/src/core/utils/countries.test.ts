import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { formatMoney, formatPhoneNumber, matchesPhone } from './format.ts';

it('uses the same countries as the API', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(read('./countries.ts'), read('../../../../api/src/common/utils/countries.ts'));
});

it('writes amounts with the currency they are in', () => {
  assert.equal(formatMoney(1500, false, 'EGP'), '1,500.00 EGP');
  assert.equal(formatMoney('1500.4', true, 'SAR'), '1,500 SAR');
  assert.equal(formatMoney(null, true, ''), '0');
});

it('reads numbers with and without a country code', () => {
  assert.equal(formatPhoneNumber('05321234567'), '+90 532 123 4567');
  assert.equal(formatPhoneNumber('+966501234567'), '+966 50 123 4567');
  assert.equal(matchesPhone('+905321234567', '0532123'), true);
  assert.equal(matchesPhone('+905321234567', '055'), false);
});
