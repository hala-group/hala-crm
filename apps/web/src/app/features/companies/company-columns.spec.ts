import { describe, expect, it } from 'vitest';
import { guessColumns, mappingError } from './company-columns';

describe('company file columns', () => {
  it('recognises Arabic and English titles in any order', () => {
    expect(guessColumns(['الدولة', 'رقم الهاتف', 'اسم الشركة', 'الإيميل'])).toEqual({ country: 0, whatsapp: 1, companyName: 2, email: 3 });
    expect(guessColumns(['Company_Name', ' COUNTRY ', 'Industry'])).toEqual({ companyName: 0, country: 1, sector: 2 });
  });
  it('leaves unknown titles for the user to choose', () => {
    expect(guessColumns(['عمود 1', 'رمز'])).toEqual({});
  });
  it('requires the name and country and rejects a repeated column', () => {
    expect(mappingError({ companyName: 0 })).toContain('الدولة');
    expect(mappingError({ companyName: 0, country: 0 })).toContain('نفسه');
    expect(mappingError({ companyName: 0, country: 1 })).toBe('');
  });
});
