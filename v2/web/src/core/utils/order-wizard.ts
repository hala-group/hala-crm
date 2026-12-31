import type { Domain, DomainService } from '../api/domains.api';
import { company } from './company.ts';
import { COUNTRIES, countryOfPhone, findCountry, internationalPhone, phoneDigits, type Country } from './countries.ts';

/** The flag of a country, from its two letters. */
export const flagOf = ({ code }: Country): string =>
  String.fromCodePoint(...[...code].map((letter) => 0x1f1a5 + letter.charCodeAt(0)));

/** Countries for a list, that of the company first. */
export function countriesFrom(home: string): Country[] {
  return [...COUNTRIES].sort((a, b) => Number(b.code === home) - Number(a.code === home));
}

export function splitPhoneWithCountry(phone: string | null | undefined): { country: string; nationalNumber: string } {
  const home = company().country;
  if (!phoneDigits(phone)) return { country: home, nationalNumber: '' };
  const full = internationalPhone(phone ?? '', home);
  const found = countryOfPhone(full);
  if (!found) return { country: home, nationalNumber: phoneDigits(phone) };
  // Several countries can share a calling code.
  const country = findCountry(home)?.dial === found.dial ? home : found.code;
  return { country, nationalNumber: full.slice(1 + found.dial.length) };
}

/** The number to store: "0100…" and "20100…" typed for Egypt both become "+20100…". */
export function normalizePhoneForSubmit(country: string, input: string): string {
  const dial = findCountry(country)?.dial;
  let digits = phoneDigits(input);
  if (!digits || !dial) return digits && `+${digits}`;
  if (input.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.startsWith(dial) && digits.length - dial.length >= 8) digits = digits.slice(dial.length);
  return `+${dial}${digits.replace(/^0/, '')}`;
}

export function validatePhoneField(country: string, input: string): string | undefined {
  if (!phoneDigits(input)) return 'رقم الهاتف مطلوب.';
  const digits = phoneDigits(normalizePhoneForSubmit(country, input));
  return digits.length < 9 || digits.length > 15 ? 'يرجى إدخال رقم هاتف صحيح.' : undefined;
}

export function validateWizardCustomer(fields: {
  fullName: string;
  country: string;
  phoneInput: string;
  email: string;
}): Record<string, string | undefined> {
  const name = fields.fullName.trim();
  const email = fields.email.trim();
  return {
    fullName: !name
      ? 'يرجى إدخال اسم العميل الكامل.'
      : name.length < 2
        ? 'الاسم يجب أن يتكون من حرفين على الأقل.'
        : undefined,
    phone: validatePhoneField(fields.country, fields.phoneInput),
    email: email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'صيغة البريد الإلكتروني غير صحيحة.' : undefined,
  };
}

/** A service being ordered, as typed. */
export interface LineDraft {
  /** ID of a stored item while an order is being edited. */
  id?: string;
  serviceId: string;
  name: string;
  recurring: boolean;
  durationMonths: string;
  price: string;
  quantity: string;
}

/** Offers the price of a service only when it is in the currency of the order. */
export function lineOfService(service: DomainService, currency: string): LineDraft {
  const priced = service.default_price != null && (!service.currency || service.currency === currency);
  return {
    serviceId: service.id,
    name: service.name,
    recurring: service.type === 'recurring',
    durationMonths: service.duration_months ? String(service.duration_months) : '',
    price: priced ? String(service.default_price) : '',
    quantity: '1',
  };
}

const round = (amount: number) => Math.round(amount * 100) / 100;
export const lineTotal = ({ price, quantity }: Pick<LineDraft, 'price' | 'quantity'>): number =>
  round((Number(price) || 0) * (Number(quantity) || 0));

export function validateLine(line: LineDraft): { price?: string; quantity?: string; duration?: string } {
  const whole = (text: string, most: number) => /^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= most;
  const price = Number(line.price);
  return {
    price: line.price.trim() === '' || !(price >= 0) || round(price) !== price ? 'أدخل سعراً صحيحاً (0 أو أكثر).' : undefined,
    quantity: whole(line.quantity, 100_000) ? undefined : 'أدخل عدداً صحيحاً.',
    duration: !line.recurring || whole(line.durationMonths, 120) ? undefined : 'من شهر إلى 120 شهراً.',
  };
}

export const lineIsValid = (line: LineDraft): boolean => !Object.values(validateLine(line)).some(Boolean);

export const lineToDto = ({ id, serviceId, price, quantity, recurring, durationMonths }: LineDraft) => ({
  ...(id ? { id } : {}),
  service_id: serviceId,
  unit_price: Number(price),
  quantity: Number(quantity),
  ...(recurring ? { duration_months: Number(durationMonths) } : {}),
});

/** What can still be added to an order: the services in use that it does not have yet. */
export const servicesToAdd = (domain: Pick<Domain, 'services'> | undefined, lines: LineDraft[]): DomainService[] =>
  (domain?.services ?? []).filter(({ id, is_active }) => is_active && !lines.some(({ serviceId }) => serviceId === id));
