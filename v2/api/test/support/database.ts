import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { inject } from 'vitest';
import { Database, runAsSystem } from '../../src/database';
import { Customer } from '../../src/modules/customers/entities/customer.entity';
import { AuditLogService } from '../../src/modules/audit-log/audit-log.service';
import { DomainsService } from '../../src/modules/domains/domains.service';
import { DomainMember } from '../../src/modules/domains/entities/domain-member.entity';
import { Domain } from '../../src/modules/domains/entities/domain.entity';
import { Service } from '../../src/modules/domains/entities/service.entity';
import { EmailMailbox } from '../../src/modules/emails/entities/email.entities';
import { Conversation } from '../../src/modules/inbox/entities/conversation.entity';
import { SessionService } from '../../src/modules/session/session.service';
import { WhatsappAccount } from '../../src/modules/whatsapp/entities/whatsapp-account.entity';
import { Lead } from '../../src/modules/leads/entities/lead.entity';
import { OrderItem } from '../../src/modules/orders/entities/order-item.entity';
import { Order } from '../../src/modules/orders/entities/order.entity';
import { Tenant } from '../../src/modules/tenants/entities/tenant.entity';
import { User, UserRole } from '../../src/modules/users/entities/user.entity';

/** The address of a database that no other spec file uses. */
export function testUri(): string {
  const uri = new URL(inject('mongoUri'));
  uri.pathname = `/hala_test_${randomUUID().slice(0, 8)}`;
  return uri.toString();
}

/** Shortcuts that store records with whatever a test does not care about filled in. */
export function fixtures(database: Database) {
  let count = 0;
  const next = () => ++count;

  const save = async <T extends object>(entity: new () => T, values: Partial<T>): Promise<T> => {
    const repository = database.repository(entity);
    return runAsSystem(() => repository.save(repository.create(values)));
  };

  const mainDomains = new Map<string, Promise<Domain>>();
  const domain = (tenant_id: string, values: Partial<Domain> = {}) =>
    save(Domain, { tenant_id, name: `Domain ${next()}`, ...values });
  /** The domain of records and employees for which a test names none. */
  const mainDomain = (tenant_id: string) => {
    if (!mainDomains.has(tenant_id)) mainDomains.set(tenant_id, domain(tenant_id));
    return mainDomains.get(tenant_id)!;
  };
  const member = (tenant_id: string, domain_id: string, user_id: string, account_ids?: string[]) =>
    save(DomainMember, { tenant_id, domain_id, user_id, all_accounts: !account_ids, account_ids: account_ids ?? [] });

  const service = async (tenant_id: string, values: Partial<Service> = {}) =>
    save(Service, {
      tenant_id,
      domain_id: values.domain_id ?? (await mainDomain(tenant_id)).id,
      name: `Service ${next()}`,
      default_price: 100,
      currency: 'USD',
      ...values,
    });

  return {
    repository: <T extends object>(entity: new () => T) => database.repository(entity),
    save,
    service,
    domain,
    mainDomain,
    member,
    tenant: (values: Partial<Tenant> = {}) => {
      const number = next();
      return save(Tenant, { currency: 'USD', name: `Company ${number}`, slug: `company-${number}`, ...values });
    },
    /** Employees join the main domain unless `join` is false. */
    user: async (tenant_id: string, values: Partial<User> = {}, join = true) => {
      const number = next();
      const user = await save(User, {
        tenant_id,
        name: `User ${number}`,
        email: `user${number}@example.test`,
        password_hash: 'hash',
        role: UserRole.SALES_REP,
        ...values,
      });
      if (join && user.role !== UserRole.ADMIN) await member(tenant_id, (await mainDomain(tenant_id)).id, user.id);
      return user;
    },
    customer: async (tenant_id: string, values: Partial<Customer> = {}) => {
      const number = next();
      return save(Customer, {
        tenant_id,
        name: `Customer ${number}`,
        phone: `+1313555${String(number).padStart(4, '0')}`,
        city: 'Dearborn',
        domain_ids: values.domain_ids ?? [(await mainDomain(tenant_id)).id],
        ...values,
      });
    },
    lead: async (tenant_id: string, customer_id: string, values: Partial<Lead> = {}) =>
      save(Lead, { tenant_id, customer_id, domain_id: values.domain_id ?? (await mainDomain(tenant_id)).id, ...values }),
    /** One unit of a service in an order. */
    item: (order: Order, service: Service, values: Partial<OrderItem> = {}) =>
      save(OrderItem, {
        tenant_id: order.tenant_id,
        order_id: order.id,
        service_id: service.id,
        name: service.name,
        type: service.type,
        unit_price: order.price,
        total: order.price,
        ...values,
      }),
    order: async (tenant_id: string, customer_id: string, values: Partial<Order> = {}) =>
      save(Order, {
        tenant_id,
        domain_id: values.domain_id ?? (await mainDomain(tenant_id)).id,
        customer_id,
        order_number: `ORD-${next()}`,
        currency: 'USD',
        price: 100,
        total_amount: values.price ?? 100,
        ...values,
      }),
  };
}
export type Fixtures = ReturnType<typeof fixtures>;

/** Connects to an empty database with every collection and index in place. */
export async function openTestDatabase() {
  const connection = await mongoose
    .createConnection(testUri(), { ignoreUndefined: true, autoIndex: false, autoCreate: false })
    .asPromise();
  const database = new Database(connection);
  await database.prepare();

  return {
    database,
    domains: new DomainsService(
      database.repository(Domain),
      database.repository(Service),
      database.repository(DomainMember),
      database.repository(WhatsappAccount),
      database.repository(Conversation),
      database.repository(User),
      database.repository(EmailMailbox),
      { accessChanged: () => undefined } as unknown as SessionService,
      { log: async () => null } as unknown as AuditLogService,
    ),
    ...fixtures(database),
    async close() {
      await connection.dropDatabase();
      await connection.close();
    },
  };
}

export type TestDatabase = Awaited<ReturnType<typeof openTestDatabase>>;
