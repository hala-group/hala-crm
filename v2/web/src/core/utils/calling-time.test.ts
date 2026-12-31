import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  formatArabicTime12,
  formatCountdownArabic,
  formatDateTimeInputInTimezone,
  getCallingStatus,
  getFriendlyTimezoneName,
  offsetFromCompany,
  resolveCustomerTimezone,
  zonedDateTimeToUtcDate,
} from './calling-time.ts';
import { DEFAULT_COMPANY, setCompany } from './company.ts';

const callWindow = { startTime: '09:00', endTime: '21:00' };

describe('time of customers', () => {
  afterEach(() => setCompany(DEFAULT_COMPANY));

  it('takes the time of the country of the number, then of the one on file, then of the company', () => {
    assert.equal(resolveCustomerTimezone('+966501234567'), 'Asia/Riyadh');
    assert.equal(resolveCustomerTimezone('+966501234567', 'EG'), 'Asia/Riyadh');
    assert.equal(resolveCustomerTimezone('05321234567'), 'Europe/Istanbul');
    assert.equal(resolveCustomerTimezone('lid:123', 'SA'), 'Asia/Riyadh');
    assert.equal(resolveCustomerTimezone(null, null), 'Europe/Istanbul');
    // The United States and Canada share "+1".
    assert.equal(resolveCustomerTimezone('+14165550100', 'CA'), 'America/Toronto');
    setCompany({ ...DEFAULT_COMPANY, country: 'AE', timezone: 'Asia/Dubai' });
    assert.equal(resolveCustomerTimezone(null, null), 'Asia/Dubai');
    assert.equal(resolveCustomerTimezone('0501234567'), 'Asia/Dubai');
  });

  it('says whether a call suits now', () => {
    const at = (utc: string) => getCallingStatus('Asia/Riyadh', new Date(utc), callWindow);
    const noon = at('2026-12-03T09:00:00.000Z');
    assert.deepEqual([noon.status, noon.isCallingAllowed, noon.localTime], ['allowed', true, '12:00 م']);
    assert.equal(at('2026-12-03T05:25:00.000Z').title, 'يُفتح الاتصال بعد 35 د');
    assert.equal(at('2026-12-03T17:20:00.000Z').title, 'يُغلق الاتصال بعد 40 د');
    const early = at('2026-12-03T02:58:00.000Z');
    assert.equal(early.status, 'forbidden');
    assert.match(early.countdown, /3 س و2 د/);
    assert.equal(early.nextWindowStart.toISOString(), '2026-12-03T06:00:00.000Z');
    assert.equal(at('2026-12-03T20:00:00.000Z').nextWindowStart.toISOString(), '2026-12-04T06:00:00.000Z');
  });

  it('handles calling hours that pass midnight', () => {
    const night = { startTime: '20:00', endTime: '02:00' };
    const at = (utc: string) => getCallingStatus('Africa/Cairo', new Date(utc), night).status;
    assert.equal(at('2026-12-03T21:00:00.000Z'), 'allowed');
    assert.equal(at('2026-12-03T23:30:00.000Z'), 'warning');
    assert.equal(at('2026-12-03T10:00:00.000Z'), 'forbidden');
  });

  it('describes places and spans', () => {
    const winter = new Date('2026-12-03T12:00:00.000Z');
    assert.equal(getFriendlyTimezoneName('Africa/Cairo'), 'توقيت مصر');
    assert.equal(offsetFromCompany('Europe/Istanbul', winter), 'نفس توقيت الشركة');
    assert.equal(offsetFromCompany('Asia/Dubai', winter), 'يسبق توقيت الشركة بمقدار 1 س');
    assert.equal(offsetFromCompany('Europe/London', winter), 'يتأخر عن توقيت الشركة بمقدار 3 س');
    assert.equal(formatCountdownArabic(182), '3 س و2 د');
  });

  it('turns a time at the customer into the exact moment and back', () => {
    const date = zonedDateTimeToUtcDate('2026-01-15T09:00', 'Asia/Riyadh');
    assert.equal(date?.toISOString(), '2026-01-15T06:00:00.000Z');
    assert.equal(formatArabicTime12(date!, 'Africa/Cairo'), '8:00 ص');
    assert.equal(formatDateTimeInputInTimezone(date!, 'Asia/Riyadh'), '2026-01-15T09:00');
  });
});
