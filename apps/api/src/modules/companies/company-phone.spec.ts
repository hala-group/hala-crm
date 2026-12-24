import { describe, expect, it } from 'vitest';
import { parseCompanyPhone } from './company-phone.js';

describe('parseCompanyPhone', () => {
  it('normalizes international forms of the same number to one value', () => {
    for (const value of ['+201001234567', '00201001234567', '201001234567', '+20 100-123-4567', '+٢٠١٠٠١٢٣٤٥٦٧']) {
      expect(parseCompanyPhone(value)).toEqual({ phone: '+201001234567' });
    }
  });
  it('rejects local numbers instead of guessing their country', () => {
    for (const value of ['01001234567', '1001234567', '0501234567']) expect(parseCompanyPhone(value)).toHaveProperty('reason');
  });
  it('rejects text and out-of-range lengths', () => {
    for (const value of ['abc', '+123', '+1234567890123456']) expect(parseCompanyPhone(value)).toHaveProperty('reason');
  });
});
