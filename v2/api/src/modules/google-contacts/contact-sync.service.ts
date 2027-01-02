import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { GoogleError } from '../../common/google/google-client';
import { SecretBox } from '../../common/utils/secret-box.util';
import { InjectRepository, Repository, runAsSystem, runAsTenant } from '../../database';
import { Customer } from '../customers/entities/customer.entity';
import { Domain } from '../domains/entities/domain.entity';
import { DriveConnection } from '../drive/entities/drive.entities';
import { GoogleContact, GoogleContactLabel, type SentContact } from './google-contact.entities';
import { BATCH, customerOf, GoogleContactsClient, MY_CONTACTS } from './google-contacts.client';

const EVERY_MS = 60_000;
const LEASE_MS = 10 * 60_000;
/** What is not sent by then waits for the next round, well before the lease ends. */
const ROUND_MS = 60_000;
/** Without changes in the CRM, the labels at Google are looked at this often. */
const IDLE_MS = 60 * 60_000;

const is = (error: unknown, kind: GoogleError['kind']) => error instanceof GoogleError && error.kind === kind;
const isBusy = (error: unknown) => error instanceof GoogleError && error.detail.startsWith('429');
const digits = (phone: string | undefined) => (phone ?? '').replace(/\D/g, '');
const lower = (email: string | undefined) => (email ?? '').trim().toLowerCase();

interface Round {
  connection: DriveConnection;
  access: string;
  deadline: number;
}

/**
 * Puts the customers into the contacts of the Google account of the company, each with a label for every domain.
 * Nothing comes back from there.
 */
@Injectable()
export class ContactSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ContactSyncService.name);
  private readonly workerId = randomUUID();
  private timer?: NodeJS.Timeout;
  /** The state of the customers that is completely at Google, by connection. */
  private readonly done = new Map<string, { state: string; until: number }>();

  constructor(
    @InjectRepository(DriveConnection) private readonly connections: Repository<DriveConnection>,
    @InjectRepository(GoogleContact) private readonly contacts: Repository<GoogleContact>,
    @InjectRepository(GoogleContactLabel) private readonly labels: Repository<GoogleContactLabel>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(Domain) private readonly domains: Repository<Domain>,
    private readonly google: GoogleContactsClient,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.google.isConfigured) return;
    this.timer = setInterval(() => void this.sync().catch(() => this.logger.warn('The contacts could not be read')), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async sync(): Promise<void> {
    const connections = await runAsSystem(() => this.connections.find({ where: { has_contacts: true } }));
    await Promise.allSettled(connections.map(({ id }) => this.syncOne(id)));
  }

  async syncOne(id: string): Promise<void> {
    const connection = await this.lease(id);
    if (!connection) return;
    await runAsTenant(connection.tenant_id, async () => {
      try {
        // Only an administrator can give the permission again.
        if (connection.contacts_problem !== 'access') await this.bringUpToDate(connection);
        await this.release(connection);
      } catch (error) {
        // Google asked to wait; the next round goes on.
        if (isBusy(error)) return await this.release(connection);
        const kind = error instanceof GoogleError ? error.kind : 'connection';
        this.logger.warn(`Contacts ${id} are not up to date: ${error instanceof GoogleError ? error.message : 'internal error'}`);
        await this.release(connection, { contacts_problem: kind === 'access' || kind === 'setup' ? kind : 'connection' });
      }
    });
  }

  /** Null while another round works on the contacts, or when they are off. */
  private async lease(id: string): Promise<DriveConnection | null> {
    const now = new Date();
    return runAsSystem(async () => {
      const { modifiedCount } = await this.connections.model.updateOne(
        { _id: id, has_contacts: true, $or: [{ contacts_lease_until: null }, { contacts_lease_until: { $lt: now } }] },
        { $set: { contacts_lease_owner: this.workerId, contacts_lease_until: new Date(now.getTime() + LEASE_MS) } },
      );
      return modifiedCount ? this.connections.findOne({ where: { id } }) : null;
    });
  }

  private async release({ id, tenant_id }: DriveConnection, changes: Partial<DriveConnection> = {}): Promise<void> {
    await this.connections.update({ id, tenant_id, contacts_lease_owner: this.workerId }, { ...changes, contacts_lease_until: null });
  }

  private async bringUpToDate(connection: DriveConnection): Promise<void> {
    const { id, tenant_id } = connection;
    const domains = await this.domains.find({ where: { tenant_id }, order: { created_at: 'ASC' } });
    const state = await this.stateOf(tenant_id, domains);
    const last = this.done.get(id);
    if (!connection.contacts_problem && last?.state === state && last.until > Date.now()) return;

    const round = (access: string) => this.send({ connection, access, deadline: Date.now() + ROUND_MS }, domains);
    const refreshToken = this.tokenOf(connection);
    const isDone = await this.google.accessToken(refreshToken).then(round).catch(async (error) => {
      if (!is(error, 'expired')) throw error;
      return round(await this.google.freshToken(refreshToken));
    });
    if (!isDone) return;
    this.done.set(id, { state, until: Date.now() + IDLE_MS });
    await this.connections.update({ id, tenant_id }, { contacts_synced_at: new Date(), contacts_problem: null });
  }

  /** Changes whenever a customer or domain does. */
  private async stateOf(tenant_id: string, domains: Domain[]): Promise<string> {
    const [count, [latest]] = await Promise.all([
      this.customers.count({ where: { tenant_id } }),
      this.customers.find({ where: { tenant_id }, order: { updated_at: 'DESC' }, take: 1, select: { id: true, updated_at: true } }),
    ]);
    return JSON.stringify([count, latest?.id, latest?.updated_at, domains.map(({ id, name }) => [id, name])]);
  }

  /** Whether everything is at Google now. */
  private async send(round: Round, domains: Domain[]): Promise<boolean> {
    const { connection: { id: connection_id, tenant_id }, deadline } = round;
    const groups = await this.labelsFor(round, domains);
    const customers = await this.customers.find({
      where: { tenant_id }, order: { created_at: 'ASC' },
      select: { id: true, name: true, phone: true, email: true, other_emails: true, domain_ids: true },
    });
    const wanted = new Map(customers.map((customer) => [customer.id, wantedOf(customer, groups)]));
    await this.recognize(round, wanted);
    const known = await this.contacts.find({ where: { tenant_id, connection_id } });

    const ours = new Set(groups.values());
    for (const contact of known) {
      if (Date.now() > deadline) return false;
      const values = wanted.get(contact.customer_id);
      if (!values) await this.remove(round, contact, ours);
      else if (!contact.is_gone && !isDeepStrictEqual(contact.sent, values)) await this.update(round, contact, values, ours);
    }
    const there = new Set(known.map(({ customer_id }) => customer_id));
    const missing = [...wanted].filter(([id]) => !there.has(id));
    for (let start = 0; start < missing.length; start += BATCH) {
      if (Date.now() > deadline) return false;
      await this.create(round, missing.slice(start, start + BATCH));
    }
    return true;
  }

  /** The label of each domain, made or renamed where needed. */
  private async labelsFor({ connection: { id: connection_id, tenant_id }, access }: Round, domains: Domain[]): Promise<Map<string, string>> {
    const there = await this.google.groups(access);
    const rows = await this.labels.find({ where: { tenant_id, connection_id } });
    const result = new Map<string, string>();
    for (const { id: domain_id, name } of domains) {
      const row = rows.find((label) => label.domain_id === domain_id);
      const own = there.find(({ resourceName }) => resourceName === row?.resource_name);
      const named = there.find((group) => group.name === name);
      let group = own;
      if (own && own.name !== name && !named) group = await this.google.renameGroup(access, own, name);
      // Someone deleted the label, or there is none yet.
      group ??= named ?? (await this.google.createGroup(access, name));
      result.set(domain_id, group.resourceName);
      if (!row) await this.labels.save(this.labels.create({ tenant_id, connection_id, domain_id, resource_name: group.resourceName }));
      else if (row.resource_name !== group.resourceName)
        await this.labels.update({ id: row.id, tenant_id }, { resource_name: group.resourceName });
    }
    return result;
  }

  /** Looks for customers among the contacts that are already there, so that none is made twice. */
  private async recognize({ connection, access }: Round, wanted: Map<string, SentContact>): Promise<void> {
    if (connection.contacts_are_known) return;
    const { id: connection_id, tenant_id } = connection;
    const linked = new Set((await this.contacts.find({ where: { tenant_id, connection_id }, select: { id: true, customer_id: true } })).map(({ customer_id }) => customer_id));
    const byPhone = new Map([...wanted].filter(([id, { phone }]) => !linked.has(id) && digits(phone)).map(([id, { phone }]) => [digits(phone), id]));
    const found = new Map<string, Partial<GoogleContact>>();
    for (let pageToken: string | null = null; ; ) {
      const { people, next } = await this.google.list(access, pageToken);
      for (const person of people) {
        const made = customerOf(person);
        if (made && wanted.has(made) && !linked.has(made)) found.set(made, { resource_name: person.resourceName, is_own: true });
        for (const { value, canonicalForm } of made ? [] : person.phoneNumbers ?? []) {
          const customer_id = byPhone.get(digits(canonicalForm ?? value));
          if (customer_id && !found.has(customer_id)) found.set(customer_id, { resource_name: person.resourceName, is_own: false });
        }
      }
      if (!next) break;
      pageToken = next;
    }
    await this.contacts.save([...found].map(([customer_id, values]) => this.contacts.create({ ...values, tenant_id, connection_id, customer_id })));
    await this.know(connection, true);
  }

  private async know(connection: DriveConnection, contacts_are_known: boolean): Promise<void> {
    connection.contacts_are_known = contacts_are_known;
    await this.connections.update({ id: connection.id, tenant_id: connection.tenant_id }, { contacts_are_known });
  }

  private async create({ connection, access }: Round, customers: [string, SentContact][]): Promise<void> {
    const { id: connection_id, tenant_id } = connection;
    const store = (customer_id: string, resource_name: string | null, sent: SentContact) =>
      this.contacts.create({ tenant_id, connection_id, customer_id, resource_name, sent });
    // If the answer is lost, the next round first looks at what arrived.
    await this.know(connection, false);
    try {
      const made = await this.google.create(access, customers.map(([customer_id, { name, phone, emails, groups }]) => ({
        customer_id, name, phones: phone ? [{ value: phone }] : [], emails: emails.map((value) => ({ value })), groups: [MY_CONTACTS, ...groups],
      })));
      const names = new Map(made.map((person) => [customerOf(person), person.resourceName]));
      if (customers.some(([id]) => !names.has(id))) throw new GoogleError('connection', 'not every contact was confirmed');
      await this.contacts.save(customers.map(([id, sent]) => store(id, names.get(id)!, sent)));
    } catch (error) {
      if (!is(error, 'refused')) throw error;
      // One contact that Google does not accept must not hold back the others.
      if (customers.length > 1) {
        const half = Math.ceil(customers.length / 2);
        await this.create({ connection, access, deadline: 0 }, customers.slice(0, half));
        return this.create({ connection, access, deadline: 0 }, customers.slice(half));
      }
      const [[id, sent]] = customers;
      this.logger.warn(`Google refused the contact of customer ${id}: ${(error as GoogleError).detail}`);
      await this.contacts.save(store(id, null, sent));
    }
    await this.know(connection, true);
  }

  private async update({ access, connection }: Round, contact: GoogleContact, values: SentContact, ours: Set<string>): Promise<void> {
    const { id, tenant_id, sent, is_own } = contact;
    // Google refused it before; with other values it may accept it.
    if (!contact.resource_name) {
      await this.contacts.delete({ id, tenant_id });
      return this.create({ connection, access, deadline: 0 }, [[contact.customer_id, values]]);
    }
    try {
      const current = await this.google.get(access, contact.resource_name);
      const phones = (current.phoneNumbers ?? []).filter(({ value }) => !is_own || sent?.phone === values.phone || digits(value) !== digits(sent?.phone));
      if (values.phone && !phones.some(({ value, canonicalForm }) => [value, canonicalForm].some((phone) => digits(phone) === digits(values.phone))))
        phones.push({ value: values.phone });
      const withdrawn = (sent?.emails ?? []).filter((email) => !values.emails.includes(email));
      const emails = (current.emailAddresses ?? []).filter(({ value }) => !withdrawn.includes(lower(value)));
      for (const value of values.emails) if (!emails.some((email) => lower(email.value) === value)) emails.push({ value });
      await this.google.update(access, current, {
        ...(is_own && sent?.name !== values.name ? { name: values.name } : {}), phones, emails, groups: groupsOf(current.memberships, values.groups, ours),
      });
    } catch (error) {
      if (is(error, 'missing')) return void (await this.contacts.update({ id, tenant_id }, { is_gone: true }));
      if (!is(error, 'refused')) throw error;
      this.logger.warn(`Google refused a change to the contact of customer ${contact.customer_id}: ${(error as GoogleError).detail}`);
    }
    await this.contacts.update({ id, tenant_id }, { sent: values });
  }

  /** The customer was deleted. */
  private async remove({ access }: Round, { id, tenant_id, resource_name, is_own, is_gone }: GoogleContact, ours: Set<string>): Promise<void> {
    if (resource_name && !is_gone)
      try {
        if (is_own) await this.google.remove(access, resource_name);
        else {
          const current = await this.google.get(access, resource_name);
          await this.google.update(access, current, {
            phones: current.phoneNumbers ?? [], emails: current.emailAddresses ?? [], groups: groupsOf(current.memberships, [], ours),
          });
        }
      } catch (error) {
        if (!is(error, 'missing') && !is(error, 'refused')) throw error;
      }
    await this.contacts.delete({ id, tenant_id });
  }

  private tokenOf({ refresh_token }: DriveConnection): string {
    try {
      return new SecretBox(this.config.get<string>('WHATSAPP_ENCRYPTION_KEY')).decrypt(refresh_token);
    } catch {
      throw new GoogleError('access', 'the stored permission cannot be decrypted');
    }
  }
}

function wantedOf({ name, phone, email, other_emails, domain_ids }: Customer, groups: Map<string, string>): SentContact {
  return {
    name: name?.trim() || phone,
    phone: phone ?? '',
    emails: [...new Set([email, ...(other_emails ?? [])].map((value) => lower(value ?? '')).filter(Boolean))],
    groups: domain_ids.map((id) => groups.get(id)).filter((group) => group !== undefined).sort(),
  };
}

/** Labels that people set at Google stay. A contact needs at least one group. */
function groupsOf(memberships: { contactGroupMembership?: { contactGroupResourceName?: string } }[] | undefined, wanted: string[], ours: Set<string>): string[] {
  const there = (memberships ?? []).map(({ contactGroupMembership }) => contactGroupMembership?.contactGroupResourceName).filter((name) => name !== undefined);
  const groups = [...new Set([...there.filter((name) => !ours.has(name)), ...wanted])];
  return groups.length ? groups : [MY_CONTACTS];
}
