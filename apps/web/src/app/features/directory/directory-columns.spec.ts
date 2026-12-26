import { describe, expect, it } from 'vitest';
import { COMPANIES_DIRECTORY } from '../companies/companies.directory';
import { INDIVIDUALS_DIRECTORY } from '../individuals/individuals.directory';
import { guessColumns, mappingError } from './directory-columns';

describe('company file columns', () => {
  it('recognises Arabic and English titles in any order', () => {
    expect(guessColumns(COMPANIES_DIRECTORY.fields, ['الدولة', 'رقم الهاتف', 'اسم الشركة', 'الإيميل'])).toEqual({ country: 0, whatsapp: 1, companyName: 2, email: 3 });
    expect(guessColumns(COMPANIES_DIRECTORY.fields, ['Company_Name', ' COUNTRY ', 'Industry'])).toEqual({ companyName: 0, country: 1, sector: 2 });
  });
  it('leaves unknown titles for the user to choose', () => {
    expect(guessColumns(COMPANIES_DIRECTORY.fields, ['عمود 1', 'رمز'])).toEqual({});
  });
  it('requires the name and country and rejects a repeated column', () => {
    expect(mappingError(COMPANIES_DIRECTORY, { companyName: 0 })).toContain('الدولة');
    expect(mappingError(COMPANIES_DIRECTORY, { companyName: 0, country: 0 })).toContain('نفسه');
    expect(mappingError(COMPANIES_DIRECTORY, { companyName: 0, country: 1 })).toBe('');
  });
  it('asks individuals for a name and one way to reach them', () => {
    expect(guessColumns(INDIVIDUALS_DIRECTORY.fields, ['رقم الجوال', 'نوع التأشيرة', 'الاسم'])).toEqual({ whatsapp: 0, service: 1, fullName: 2 });
    expect(mappingError(INDIVIDUALS_DIRECTORY, { fullName: 0, country: 1 })).toContain('واتساب أو البريد');
    expect(mappingError(INDIVIDUALS_DIRECTORY, { whatsapp: 0 })).toContain('الاسم');
    expect(mappingError(INDIVIDUALS_DIRECTORY, { fullName: 0, email: 1 })).toBe('');
  });
});
