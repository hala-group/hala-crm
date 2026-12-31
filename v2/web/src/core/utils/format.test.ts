import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatArabicDateTime,
  formatArabicTime,
  formatChatDateSeparator,
  formatDateShort,
  formatInboxRelativeTime,
  formatLastSeenArabic,
  formatPhoneNumber,
  formatRelative7Days,
  formatRelativeContact,
  matchesSearch,
} from './format.ts';

it('finds a name by any of its words, however its letters are written', () => {
  assert.equal(matchesSearch('تأشيرة سياحية', 'سياحيه تاشيرة'), true);
  assert.equal(matchesSearch('Web Hosting', ' host '), true);
  assert.equal(matchesSearch('تأشيرة سياحية', 'دراسية'), false);
  assert.equal(matchesSearch('تأشيرة', ' '), true);
});

describe('formatPhoneNumber', () => {
  it('formats international phone numbers with spaces by country while keeping + first', () => {
    assert.equal(formatPhoneNumber('+201129300444'), '+20 112 930 0444');
    assert.equal(formatPhoneNumber('201026559151'), '+20 102 655 9151');
    assert.equal(formatPhoneNumber('+249963572923'), '+249 96 357 2923');
    assert.equal(formatPhoneNumber('+15551234567'), '+1 (555) 123-4567');
  });
});

describe('formatArabicTime & formatArabicDateTime', () => {
  it('formats local time with Arabic period and full tooltip date without mm/dd/yyyy', () => {
    const morning = new Date(2026, 10, 20, 6, 54, 0);
    const evening = new Date(2026, 10, 21, 22, 36, 0);
    assert.equal(formatArabicTime(morning), '6:54 ص');
    assert.equal(formatArabicTime(evening), '10:36 م');
    assert.equal(formatArabicDateTime(morning), '20 نوفمبر 2026 · 6:54 ص');
  });

  it('uses Arabic month names instead of mm/dd for older contact dates', () => {
    const oldDate = new Date(2025, 10, 20, 12, 0, 0);
    assert.equal(formatRelativeContact(oldDate), '20 نوفمبر 2025');
  });

  it('formats compact inbox relative times and chat day separators', () => {
    const now = new Date(2026, 11, 2, 13, 0, 0);
    assert.equal(formatInboxRelativeTime(new Date(2026, 11, 2, 13, 0, 0), now), 'الآن');
    assert.equal(formatInboxRelativeTime(new Date(2026, 11, 2, 12, 55, 0), now), '5 د');
    assert.equal(formatInboxRelativeTime(new Date(2026, 11, 2, 10, 0, 0), now), '3 س');
    assert.equal(formatInboxRelativeTime(new Date(2026, 11, 1, 18, 0, 0), now), 'أمس');
    assert.equal(formatInboxRelativeTime(new Date(2026, 10, 20, 12, 0, 0), now), '20 نوفمبر');

    assert.equal(formatChatDateSeparator(new Date(2026, 11, 2, 9, 0, 0), now), 'اليوم');
    assert.equal(formatChatDateSeparator(new Date(2026, 11, 1, 22, 0, 0), now), 'أمس');
    assert.equal(formatChatDateSeparator(new Date(2026, 10, 20, 6, 54, 0), now), '20 نوفمبر 2026');

    assert.equal(
      formatLastSeenArabic(new Date(2026, 11, 2, 7, 6, 0), now),
      'آخر ظهور اليوم 7:06 ص',
    );
    assert.equal(formatLastSeenArabic(new Date(2026, 11, 1, 14, 0, 0), now), 'آخر ظهور أمس');
    assert.equal(formatDateShort(new Date(2026, 10, 20, 12, 0, 0)), '20 نوفمبر 2026');

    const recent = formatRelative7Days(new Date(2026, 11, 1, 10, 0, 0), now);
    assert.equal(recent.label, 'أمس');
    assert.equal(recent.tooltip, '1 ديسمبر 2026 · 10:00 ص');

    const older = formatRelative7Days(new Date(2026, 10, 20, 12, 0, 0), now);
    assert.equal(older.label, '20 نوفمبر 2026');
  });
});
