/** The company that sells, as its administrator entered it. Empty fields are not printed. */
export interface InvoiceSeller {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  tax_number: string | null;
  footer: string | null;
  /** PNG. */
  logo: Buffer | null;
}

export interface InvoiceLine {
  name: string;
  duration_months: number | null;
  expires_at: Date | null;
  quantity: number;
  unit_price: number;
  total: number;
}

export interface InvoiceData {
  seller: InvoiceSeller;
  customer: {
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    /** Two-letter code. */
    country: string | null;
  };
  number: string;
  issued_at: Date;
  cancelled: boolean;
  currency: string;
  items: InvoiceLine[];
  /** Fees, or discounts when negative. */
  extras: Array<{ title: string; amount: number }>;
  subtotal: number;
  total: number;
  paid: number;
  payment_method: string | null;
}

export const amountText = (amount: number, currency: string): string =>
  `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export const dateText = (date: Date): string =>
  new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(date);

export const amountDue = ({ total, paid }: InvoiceData): number => Math.max(0, Math.round((total - paid) * 100) / 100);

export function paymentState(invoice: InvoiceData): { text: string; color: string } {
  if (invoice.cancelled) return { text: 'ملغاة', color: '#b91c1c' };
  if (amountDue(invoice) === 0) return { text: 'مدفوعة بالكامل', color: '#15803d' };
  return invoice.paid > 0 ? { text: 'مدفوعة جزئياً', color: '#b45309' } : { text: 'غير مدفوعة', color: '#b91c1c' };
}

export const periodText = (months: number): string =>
  months === 1 ? 'شهر واحد' : months === 2 ? 'شهران' : months <= 10 ? `${months} أشهر` : `${months} شهراً`;
