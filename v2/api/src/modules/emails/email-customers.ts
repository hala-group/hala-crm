import { acrossDomains, Repository } from '../../database';
import { Customer } from '../customers/entities/customer.entity';

export const MAX_OTHER_EMAILS = 10;

export const cleanAddress = (value?: string | null): string => value?.trim().toLowerCase() ?? '';

/** Customers of the company with exactly this address, in any domain. Check access before returning them. */
export async function customersWithEmail(customers: Repository<Customer>, tenant_id: string, address: string): Promise<Customer[]> {
  if (!address.includes('@')) return [];
  return acrossDomains(() =>
    customers.find({ where: { tenant_id, or: [{ email: address }, { other_emails: address }] } as never, take: 10 }));
}
