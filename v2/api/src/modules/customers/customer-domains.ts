import { acrossDomains, Repository } from '../../database';
import { Customer } from './entities/customer.entity';

/** Makes a customer visible in a domain. Call it before linking a lead, order or conversation to the customer. */
export async function addToDomain(
  customers: Repository<Customer>,
  customer: Customer,
  domainId: string,
): Promise<void> {
  if (customer.domain_ids?.includes(domainId)) return;
  // Two domains may do this at the same moment, so the list is extended in the database.
  await acrossDomains(async () => {
    await customers.model.updateOne({ _id: customer.id }, { $addToSet: { domain_ids: domainId } });
  });
}
