/** Settings of the company that amounts, phone numbers and reminders follow. */
export interface CompanySettings {
  /** ISO code; empty until the settings are loaded. */
  currency: string;
  /** Two-letter code. */
  country: string;
  timezone: string;
  /** Days before the end of a service at which it counts as ending soon. */
  renewalDays: number;
  /** Message that reminds a customer to renew; empty for the usual one. */
  renewalTemplate: string;
}

export const DEFAULT_COMPANY: CompanySettings = {
  currency: '',
  country: 'TR',
  timezone: 'Europe/Istanbul',
  renewalDays: 30,
  renewalTemplate: '',
};

let current = DEFAULT_COMPANY;

/** Read by the formatting functions. Components use `useCompany()`, which also renders them again. */
export const company = (): CompanySettings => current;

export function setCompany(settings: CompanySettings): void {
  current = settings;
}
