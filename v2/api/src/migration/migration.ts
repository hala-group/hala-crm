import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Types } from 'mongoose';
import type { FileStore } from '../common/storage/file-store';
import { countryOfPhone } from '../common/utils/countries';
import { mediaPath } from '../common/utils/media.util';
import type { SecretBox } from '../common/utils/secret-box.util';
import { Database, runAsSystem } from '../database';
import type { EntityClass } from '../database/entity';
import { Customer } from '../modules/customers/entities/customer.entity';
import { DirectoryKind, DirectoryRecord } from '../modules/directory/entities/directory-record.entity';
import { DomainMember } from '../modules/domains/entities/domain-member.entity';
import { Domain } from '../modules/domains/entities/domain.entity';
import { cleanAddress, MAX_OTHER_EMAILS } from '../modules/emails/email-customers';
import { EmailMailbox, EmailMessage } from '../modules/emails/entities/email.entities';
import { Conversation, ConversationStatus } from '../modules/inbox/entities/conversation.entity';
import { Message } from '../modules/inbox/entities/message.entity';
import { LeadNote, LeadNoteType } from '../modules/leads/entities/lead-note.entity';
import { Lead } from '../modules/leads/entities/lead.entity';
import { Tenant } from '../modules/tenants/entities/tenant.entity';
import { User, UserRole } from '../modules/users/entities/user.entity';
import { WhatsappAccount, WhatsAppAccountStatus, WhatsAppConnection } from '../modules/whatsapp/entities/whatsapp-account.entity';
import { WhatsappAuthKey } from '../modules/whatsapp/entities/whatsapp-engine.entities';
import { Choices, completeChoices, openQuestions } from './choices';
import type { LegacyFiles } from './legacy-files';
import { addressOf, cut, derivedId, HIDDEN_TYPES, idOf, isNoPerson, mediaFileOf, messageOf, NOT_SENT, optionalId } from './mapping';
import { linkedPhoneOf, sessionKeysOf, sessionText } from './sessions';
import type { Old, Source } from './source';

const BATCH = 500;
const FILES_AT_ONCE = 3;
/** Which files are here already. Only this tool uses it. */
const COPIED_FILES = 'migration_files';
const LOST_FILES = 'files that the old storage no longer has';

export type Mode = 'check' | 'copy' | 'verify';

export interface MigrationOptions {
  source: Source;
  database: Database;
  choices: Partial<Choices>;
  /** The slug of the company to move. Needed when the old database has several. */
  company?: string;
  /** Moves the users and the numbers with their links to the phones, and nothing else. The engine of the current system must be stopped. */
  onlyUsersAndNumbers?: boolean;
  /** `null` leaves the files out, for a trial. */
  files: LegacyFiles | null;
  store: FileStore;
  /** For the password of the mailbox. Without them it is entered again in v2. */
  oldSecrets?: SecretBox;
  newSecrets?: SecretBox;
  log?: (line: string) => void;
}

/** Holds counts and IDs only: no names, numbers or texts of customers. */
export interface MigrationReport {
  mode: Mode;
  choices: Choices;
  questions: string[];
  /** Records of each kind that belong in v2. */
  moved: Record<string, number>;
  /** What stays behind or changes on the way, by reason. */
  notes: Record<string, number>;
  /** What must be looked at. The move is complete only when this is empty. */
  problems: Record<string, string[]>;
}

interface Person {
  id: string;
  address: string;
  contacts: Old[];
  domains: Set<string>;
}

interface LeadDraft {
  person: Person;
  domain: string;
  followUps: Old[];
}

type Values = Record<string, unknown>;
type Doc = [id: string, values: Values];

/** Moves one company from the current system to v2. */
export class Migration {
  private readonly report: MigrationReport;
  private tenantId!: string;
  private choices!: Choices;
  private readonly domainIds = new Map<string, string>();
  private readonly accounts = new Map<string, Old>();
  /** The phone of each number whose link is moved, by the ID of the number. */
  private readonly linked = new Map<string, string>();
  /** Old user IDs to those in v2, where the first administrator may exist already. */
  private readonly userIds = new Map<string, string>();
  private readonly people = new Map<string, Person>();
  /** Old conversation IDs to the one that is kept. */
  private readonly conversationIds = new Map<string, string>();
  private readonly leads = new Map<string, LeadDraft>();

  constructor(private readonly options: MigrationOptions, private readonly mode: Mode) {
    this.report = { mode, choices: { numbers: {}, roles: {} }, questions: [], moved: {}, notes: {}, problems: {} };
  }

  run(): Promise<MigrationReport> {
    return runAsSystem(async () => {
      const { source } = this.options;
      const companies = await source.all('tenants', this.options.company ? { slug: this.options.company } : {});
      if (companies.length !== 1)
        throw new Error(`The old database has ${companies.length} companies that fit. Name one of them with OLD_TENANT_SLUG`);
      const [company] = companies;
      const scope = { tenantId: company._id };
      await this.ask(scope);
      if (this.mode !== 'check') {
        if (this.report.questions.length) return this.report;
        if (this.mode === 'copy') await this.assertNotInUse();
      }
      if (this.options.onlyUsersAndNumbers) {
        await this.findLinks();
        await this.settings(company, scope);
        await this.sessions();
        return this.report;
      }
      await this.settings(company, scope);
      await this.contacts(scope);
      const copied = await this.files(scope);
      await this.conversations(scope);
      await this.messages(scope, copied);
      await this.leadsAndNotes();
      await this.directories(scope);
      await this.emails(scope, copied);
      return this.report;
    });
  }

  private note(reason: string, count = 1): void {
    if (count) this.report.notes[reason] = (this.report.notes[reason] ?? 0) + count;
  }

  private problem(kind: string, id: string): void {
    (this.report.problems[kind] ??= []).push(id);
  }

  private async ask(scope: Old): Promise<void> {
    const { source, onlyUsersAndNumbers } = this.options;
    const accounts = await source.all('whatsapp_accounts', scope);
    const choices: Partial<Choices> = onlyUsersAndNumbers
      ? { ...this.options.choices, numbers: Object.fromEntries(accounts.map(({ _id, label }) => [idOf(_id), { label, domain: label }])) }
      : this.options.choices;
    for (const account of accounts) this.accounts.set(idOf(account._id), account);
    const roles = await source.all('roles', scope);
    const used = new Set((await source.ids('users', 'roleId', scope)).map(idOf));
    this.choices = completeChoices(choices, {
      numbers: await Promise.all(accounts.map(async ({ _id, label, phoneNumber, ownJid, status, isDisabled }) => ({
        id: idOf(_id), label,
        ends_with: /(\d{4})(?::\d+)?(?:@.*)?$/.exec(phoneNumber ?? ownJid ?? '')?.[1] ?? null,
        state: isDisabled ? 'disabled' : status,
        conversations: await source.count('conversations', { ...scope, accountId: _id }),
      }))),
      roles: roles.filter(({ _id }) => used.has(idOf(_id))).map(({ key, name }) => key ?? name),
      hasMailbox: !onlyUsersAndNumbers && (await source.count('email_mailboxes', scope)) > 0,
    });
    this.report.choices = this.choices;
    this.report.questions = openQuestions(this.choices);
  }

  /** From the first link or e-mail on, v2 holds work that copying again would undo. */
  private async assertNotInUse(): Promise<void> {
    const { database } = this.options;
    const isUsed = (await database.modelOf(WhatsappAccount).exists({ $or: [{ connection: { $ne: 'unlinked' } }, { connected_at: { $ne: null } }] }))
      || (await database.modelOf(EmailMailbox).exists({ is_active: true }));
    if (isUsed) throw new Error('v2 is in use already: a number was linked or a mailbox is on. Nothing was copied');
  }

  /** Counts, stores or compares records, as the mode says. Settings are only added, because v2 may have changed them. */
  private async put(entity: EntityClass<any>, docs: Doc[], isSetting = false): Promise<void> {
    if (!docs.length) return;
    const model = this.options.database.modelOf(entity);
    const name = model.collection.collectionName;
    const ready: { _id: Types.ObjectId; values: Values }[] = [];
    for (const [id, values] of docs) {
      const doc = new model({ _id: id, updated_at: values.created_at, ...values });
      try {
        await doc.validate();
        const { _id, ...stored } = doc.toObject({ virtuals: false, getters: false });
        ready.push({ _id, values: stored });
      } catch (error: any) {
        // Only the names of the fields: the message itself would quote their content.
        this.problem('not_valid', `${name}/${id} (${Object.keys(error?.errors ?? {}).join(', ') || error?.name})`);
      }
    }
    this.report.moved[name] = (this.report.moved[name] ?? 0) + ready.length;
    if (!ready.length || this.mode === 'check') return;

    if (this.mode === 'copy') {
      await model.collection.bulkWrite(
        ready.map(({ _id, values }) => ({
          updateOne: { filter: { _id }, update: isSetting ? { $setOnInsert: values } : { $set: values }, upsert: true },
        })),
        { ordered: false },
      ).catch((error) => {
        if (error?.code !== 11000) throw error;
        for (const { index } of [error.writeErrors].flat()) this.problem('already_there_under_another_id', `${name}/${idOf(ready[index]?._id)}`);
      });
      return;
    }
    const stored = new Map((await model.collection.find({ _id: { $in: ready.map(({ _id }) => _id) } }).toArray()).map((raw) => [idOf(raw._id), raw]));
    for (const { _id, values } of ready) {
      const found = stored.get(idOf(_id));
      if (!found) this.problem('missing', `${name}/${idOf(_id)}`);
      else if (!isSetting) {
        const wrong = Object.keys(values).filter((key) => !isDeepStrictEqual(comparable(values[key]), comparable(found[key])));
        if (wrong.length) this.problem('different', `${name}/${idOf(_id)} (${wrong.join(', ')})`);
      }
    }
  }

  private async putAll(entity: EntityClass<any>, docs: Doc[], isSetting = false): Promise<void> {
    for (let start = 0; start < docs.length; start += BATCH) await this.put(entity, docs.slice(start, start + BATCH), isSetting);
  }

  /** Reads a collection part by part, so that its size does not matter. */
  private async stream(collection: string, scope: Old, work: (records: Old[]) => Promise<void>): Promise<void> {
    let part: Old[] = [];
    let done = 0;
    const flush = async () => {
      await work(part);
      done += part.length;
      part = [];
      if (done % 10_000 < BATCH) this.options.log?.(`${collection}: ${done}`);
    };
    for await (const record of this.options.source.read(collection, scope)) {
      part.push(record);
      if (part.length === BATCH) await flush();
    }
    if (part.length) await flush();
  }

  private async settings(company: Old, scope: Old): Promise<void> {
    const { source, database } = this.options;
    const existing = await database.modelOf(Tenant).findOne().lean<Old>();
    this.tenantId = idOf(existing?._id ?? company._id);
    if (!existing) {
      const { name, slug, createdAt } = company;
      await this.put(Tenant, [[this.tenantId, { name, slug, created_at: createdAt }]], true);
    }

    const roles = new Map((await source.all('roles', scope)).map((role) => [idOf(role._id), role]));
    const known = new Map((await database.modelOf(User).find().select('email').lean<Old[]>()).map(({ _id, email }) => [email.toLowerCase(), idOf(_id)]));
    const users = await source.all('users', scope);
    const docs: Doc[] = [];
    for (const user of users) {
      const email = cleanAddress(user.email);
      const id = known.get(email) ?? idOf(user._id);
      this.userIds.set(idOf(user._id), id);
      if (id !== idOf(user._id)) {
        this.note('users that v2 has already');
        continue;
      }
      const role = roles.get(idOf(user.roleId));
      const isActive = user.status === 'active' && Boolean(user.passwordHash);
      if (!isActive) this.note('users who cannot sign in (suspended, or never accepted the invitation)');
      docs.push([id, {
        tenant_id: this.tenantId, name: user.name, email, role: this.choices.roles[role?.key ?? role?.name] ?? UserRole.SALES_REP,
        // "!" fits no password.
        password_hash: user.passwordHash || '!', is_active: isActive, last_seen_at: user.lastLoginAt ?? null, created_at: user.createdAt,
      }]);
    }
    await this.putAll(User, docs, true);

    await this.domains();
    const isFirst = new Set<string>();
    await this.putAll(WhatsappAccount, [...this.accounts].map(([id, account]): Doc => {
      const domain_id = this.domainOf(id);
      const isOff = account.isDisabled || (this.options.onlyUsersAndNumbers && account.desiredState === 'disconnected');
      const is_default = !isOff && !isFirst.has(domain_id) && Boolean(isFirst.add(domain_id));
      if (account.provider !== 'baileys') this.note('numbers of the Meta API (they are linked by QR code in v2)');
      const digits = String(account.phoneNumber ?? account.ownJid ?? '').split(/[:@]/)[0].replace(/\D/g, '');
      const phone = this.linked.get(id) ?? (digits ? `+${digits}` : null);
      // The engine refuses a phone that another number holds, and unlinks it.
      const isTaken = !this.linked.has(id) && [...this.linked.values()].includes(phone ?? '');
      return [id, {
        tenant_id: this.tenantId, domain_id, name: cut(account.label, 100) ?? id, phone_number: isTaken ? null : phone, is_default,
        status: isOff ? WhatsAppAccountStatus.INACTIVE : WhatsAppAccountStatus.ACTIVE, created_at: account.createdAt,
      }];
    }), true);
    await this.access(users, roles, scope);
  }

  /** Finds the numbers that are linked to a phone. */
  private async findLinks(): Promise<void> {
    const { source, oldSecrets } = this.options;
    if (!oldSecrets || !this.options.newSecrets) throw new Error('OLD_ENCRYPTION_KEY and WHATSAPP_ENCRYPTION_KEY are needed for the links of the numbers');
    const latest = [...this.accounts].sort(([, a], [, b]) => (b.lastConnectedAt?.getTime() ?? 0) - (a.lastConnectedAt?.getTime() ?? 0));
    for (const [id, account] of latest) {
      const [credentials] = await source.all('wa_auth_states', { accountId: account._id, key: 'creds' });
      if (!credentials || account.provider !== 'baileys' || account.status === 'logged_out') {
        this.note('numbers without a link (they need a QR code)');
        continue;
      }
      let phone: string | null;
      try {
        phone = linkedPhoneOf(sessionText(credentials.valueEnc, oldSecrets));
      } catch {
        this.problem('session_cannot_be_read', id);
        continue;
      }
      if (!phone) this.note('numbers without a link (they need a QR code)');
      else if ([...this.linked.values()].includes(phone)) this.note('older links of a phone that another number holds');
      else this.linked.set(id, phone);
    }
    this.report.moved.linked_numbers = this.linked.size;
  }

  /** Copies the keys of the links. Only then are the numbers marked as linked, so that the engine never opens half a session. */
  private async sessions(): Promise<void> {
    const { source, database, oldSecrets, newSecrets } = this.options;
    const { collection } = database.modelOf(WhatsappAuthKey);
    const ready: string[] = [];
    for (const id of this.linked.keys()) {
      const own = { tenant_id: new Types.ObjectId(this.tenantId), whatsapp_account_id: new Types.ObjectId(id) };
      const texts = new Map<string, string>();
      for await (const { key, valueEnc } of source.read('wa_auth_states', { accountId: this.accounts.get(id)!._id })) {
        try {
          texts.set(key, sessionText(valueEnc, oldSecrets!));
        } catch {
          this.note('keys of a link that the current system cannot read either');
        }
      }
      const keys = sessionKeysOf(texts);
      this.report.moved.session_keys = (this.report.moved.session_keys ?? 0) + keys.size;
      if (this.mode === 'check') continue;
      if (this.mode === 'copy') {
        await collection.deleteMany(own);
        const docs = [...keys].map(([key, text]) => ({ ...own, key, value: newSecrets!.encrypt(text) }));
        for (let start = 0; start < docs.length; start += BATCH) await collection.insertMany(docs.slice(start, start + BATCH), { ordered: false });
      }
      let same = 0;
      for await (const { key, value } of collection.find(own)) if (newSecrets!.decrypt(value) === keys.get(key)) same++;
      if (same === keys.size) ready.push(id);
      else this.problem('session_not_complete', id);
    }
    if (this.mode !== 'copy' || Object.keys(this.report.problems).length) return;
    await database.modelOf(WhatsappAccount).collection.updateMany(
      { _id: { $in: ready.map((id) => new Types.ObjectId(id)) } },
      { $set: { connection: WhatsAppConnection.RECONNECTING } },
    );
  }

  /** Domains are found by name, and created when there is none. */
  private async domains(): Promise<void> {
    const { numbers, mailbox_domain, other_contacts_domain } = this.choices;
    const names = [...Object.values(numbers).map(({ domain }) => domain), mailbox_domain, other_contacts_domain];
    const known = await this.options.database.modelOf(Domain).find({ tenant_id: this.tenantId }).select('name').lean<Old[]>();
    for (const { _id, name } of known) this.domainIds.set(name.trim().toLowerCase(), idOf(_id));
    const docs: Doc[] = [];
    for (const name of names) {
      const key = name?.toLowerCase();
      if (!name || !key || this.domainIds.has(key)) continue;
      const id = derivedId('domain', this.tenantId, key);
      this.domainIds.set(key, id);
      docs.push([id, { tenant_id: this.tenantId, name, sort_order: this.domainIds.size, created_at: new Date() }]);
    }
    await this.put(Domain, docs, true);
  }

  /** `check` runs before every question is answered, and then works with a made-up domain. */
  private domainOf(accountId: string): string {
    return this.domainNamed(this.choices.numbers[accountId]?.domain);
  }
  private domainNamed(name?: string | null): string {
    return this.domainIds.get(name?.toLowerCase() ?? '') ?? derivedId('no domain yet');
  }

  private async access(users: Old[], roles: Map<string, Old>, scope: Old): Promise<void> {
    const memberships = await this.options.source.all('whatsapp_account_members', scope);
    this.note('users who could only view a number and can reply in v2', memberships.filter(({ level }) => level === 'view').length);
    const docs: Doc[] = [];
    for (const user of users) {
      const userId = this.userIds.get(idOf(user._id))!;
      const role = roles.get(idOf(user.roleId));
      if (this.choices.roles[role?.key ?? role?.name] === UserRole.ADMIN) continue;
      const seesAll = Boolean(role?.permissions?.includes('accounts:access_all'));
      const allowed = seesAll ? [...this.accounts.keys()]
        : memberships.filter((member) => idOf(member.userId) === idOf(user._id)).map(({ accountId }) => idOf(accountId));
      const byDomain = Map.groupBy(allowed.filter((id) => this.accounts.has(id)), (id) => this.domainOf(id));
      for (const [domain_id, account_ids] of byDomain)
        docs.push([derivedId('member', domain_id, userId), {
          tenant_id: this.tenantId, domain_id, user_id: userId, all_accounts: seesAll, account_ids: seesAll ? [] : account_ids, created_at: new Date(),
        }]);
    }
    await this.putAll(DomainMember, docs, true);
  }

  /** One customer for each address, with the domains and leads that follow from what was done with them. */
  private async contacts(scope: Old): Promise<void> {
    const { source } = this.options;
    const contacts = new Map((await source.all('contacts', scope)).map((contact) => [idOf(contact._id), contact]));
    const domainsOf = new Map<string, Set<string>>();
    const lastDomain = new Map<string, { domain: string; at: number }>();
    const meet = (contactId: unknown, domain: string) => {
      const id = idOf(contactId);
      if (!domainsOf.has(id)) domainsOf.set(id, new Set());
      domainsOf.get(id)!.add(domain);
    };
    for (const { contactId, accountId, lastMessageAt } of await source.all('conversations', scope, ['contactId', 'accountId', 'lastMessageAt'])) {
      const domain = this.domainOf(idOf(accountId));
      meet(contactId, domain);
      const at = lastMessageAt?.getTime() ?? 0;
      if (at >= (lastDomain.get(idOf(contactId))?.at ?? -1)) lastDomain.set(idOf(contactId), { domain, at });
    }
    const followUps = await source.all('follow_ups', scope);
    for (const { contactId, accountId } of followUps) meet(contactId, this.domainOf(idOf(accountId)));
    const mailboxDomain = this.domainNamed(this.choices.mailbox_domain);
    for (const id of await source.ids('email_messages', 'contactId', { ...scope, contactId: { $ne: null } })) meet(id, mailboxDomain);

    // Someone may have written once by number and once with a hidden identity.
    const numbers = new Map<string, string>();
    for (const { lid, waId, phoneE164, isGroup } of contacts.values()) {
      const [address, hidden] = [addressOf({ waId, phoneE164, isGroup }), addressOf({ waId: lid ?? '' })];
      if (hidden && address?.startsWith('+')) numbers.set(hidden, address);
    }

    const byAddress = new Map<string, Person>();
    for (const [id, contact] of contacts) {
      if (contact.isGroup) {
        this.note('groups');
        continue;
      }
      if (isNoPerson(contact)) {
        this.note('statuses, channels, broadcast lists and WhatsApp itself');
        continue;
      }
      const written = addressOf(contact);
      const address = numbers.get(written ?? '') ?? written;
      const met = domainsOf.get(id);
      if (!address) {
        this.note('contacts without a number', 1);
        if (met) this.problem('contact_without_number', id);
        continue;
      }
      const isDescribed = Boolean(contact.ownerUserId || contact.tags?.length || contact.emails?.length || Object.keys(contact.customFields ?? {}).length);
      const { other_contacts_domain } = this.choices;
      if (!met && !other_contacts_domain) {
        this.note(isDescribed ? 'contacts without a conversation that employees had filled in' : 'contacts without a conversation');
        continue;
      }
      let person = byAddress.get(address);
      if (person) this.note('contacts joined with another of the same number');
      else byAddress.set(address, (person = { id, address, contacts: [], domains: new Set() }));
      person.contacts.push(contact);
      for (const domain of met ?? [this.domainNamed(other_contacts_domain)]) person.domains.add(domain);
      this.people.set(id, person);
    }

    for (const followUp of followUps) {
      const person = this.people.get(idOf(followUp.contactId));
      if (person) this.leadOf(person, this.domainOf(idOf(followUp.accountId))).followUps.push(followUp);
      else this.note('follow-ups of groups or missing contacts');
    }
    for (const person of byAddress.values()) {
      const described = person.contacts.some((contact) => contact.ownerUserId || detailsOf(contact));
      if (!described || [...person.domains].some((domain) => this.leads.has(`${person.id}:${domain}`))) continue;
      const latest = person.contacts.map((contact) => lastDomain.get(idOf(contact._id))).filter((met) => met !== undefined)
        .sort((a, b) => b.at - a.at)[0];
      this.leadOf(person, latest?.domain ?? [...person.domains][0]);
    }

    await this.putAll(Customer, [...byAddress.values()].map((person): Doc => {
      const { address, contacts: same } = person;
      const pick = (field: string) => same.map((contact) => cut(contact[field], 255)).find((name) => name && name !== '.');
      const emails = [...new Set(same.flatMap((contact) => contact.emails ?? []).map(cleanAddress).filter((email) => email.includes('@')))];
      this.note('e-mail addresses beyond the limit of a customer', Math.max(0, emails.length - 1 - MAX_OTHER_EMAILS));
      const country = address.startsWith('+') ? countryOfPhone(address) : undefined;
      return [person.id, {
        tenant_id: this.tenantId, domain_ids: [...person.domains].sort(), name: pick('displayName') ?? pick('pushName') ?? address, phone: address,
        email: emails[0] ?? null, other_emails: emails.slice(1, 1 + MAX_OTHER_EMAILS), country: country?.code ?? null,
        timezone: country?.timezone ?? null, source: 'WhatsApp', created_at: earliest(same.map(({ createdAt }) => createdAt)),
      }];
    }));
  }

  private leadOf(person: Person, domain: string): LeadDraft {
    const key = `${person.id}:${domain}`;
    if (!this.leads.has(key)) this.leads.set(key, { person, domain, followUps: [] });
    return this.leads.get(key)!;
  }
  private leadId({ person, domain }: LeadDraft): string {
    return derivedId('lead', person.id, domain);
  }

  private async conversations(scope: Old): Promise<void> {
    const kept = new Map<string, { record: Old; unread: number; person: Person }>();
    // The newest one is kept, and comes first.
    const records = (await this.options.source.all('conversations', scope)).sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
    for (const record of records) {
      const person = this.people.get(idOf(record.contactId));
      if (!person || !this.accounts.has(idOf(record.accountId))) {
        this.note('conversations of groups, or without a contact or number');
        continue;
      }
      const key = `${idOf(record.accountId)}:${person.address}`;
      const same = kept.get(key);
      if (same) {
        same.unread += record.unreadCount ?? 0;
        this.note('conversations joined with another of the same person');
      } else kept.set(key, { record, unread: record.unreadCount ?? 0, person });
      this.conversationIds.set(idOf(record._id), idOf((same?.record ?? record)._id));
    }
    await this.putAll(Conversation, [...kept.values()].map(({ record, unread, person }): Doc => {
      const domain_id = this.domainOf(idOf(record.accountId));
      const lead = this.leads.get(`${person.id}:${domain_id}`);
      return [idOf(record._id), {
        tenant_id: this.tenantId, domain_id, phone_number: person.address, customer_id: person.id, lead_id: lead ? this.leadId(lead) : null,
        status: record.status === 'archived' ? ConversationStatus.CLOSED : ConversationStatus.OPEN, whatsapp_account_id: idOf(record.accountId),
        assigned_to: this.user(record.assignedUserId), last_message_at: record.lastMessageAt ?? null, unread_count: unread, created_at: record.createdAt,
      }];
    }));
  }

  private user(id: unknown): string | null {
    return this.userIds.get(idOf(id)) ?? null;
  }

  /** Returns the names of the files that are here. While checking, all of them count as present. */
  private async files(scope: Old): Promise<Set<string>> {
    const ledger = this.options.database.modelOf(Message).db.collection<{ _id: string; size: number; sha256: string }>(COPIED_FILES);
    const here = new Map((await ledger.find().toArray()).map((file) => [file._id, file]));
    const wanted: { file: string; driver: string; key: string; sha256?: string }[] = [];
    for await (const media of this.options.source.read('media', { ...scope, status: 'ready' }))
      wanted.push({ file: mediaPath(mediaFileOf(media)), driver: media.storageDriver, key: media.storageKey, sha256: media.sha256 });
    for await (const email of this.options.source.read('email_messages', scope, ['attachments', 'sourceStorageKey', 'sourceStorageDriver'])) {
      if (email.sourceStorageKey) wanted.push({ file: sourceFileOf(email), driver: email.sourceStorageDriver, key: email.sourceStorageKey });
      for (const attachment of email.attachments ?? [])
        wanted.push({ file: attachmentFileOf(attachment), driver: attachment.storageDriver, key: attachment.storageKey });
    }
    const { files } = this.options;
    if (!files) {
      if (wanted.length) this.note('files left out on request', wanted.length);
      return new Set(here.keys());
    }
    this.report.moved.files = wanted.length;
    if (this.mode === 'check') return new Set(wanted.map(({ file }) => file));

    let done = 0;
    await inParallel(wanted, FILES_AT_ONCE, async ({ file, driver, key, sha256 }) => {
      if (++done % 1_000 === 0) this.options.log?.(`files: ${done} of ${wanted.length}`);
      const known = here.get(file);
      if (this.mode === 'verify') {
        if (!known) {
          // Nothing is wrong here when the current system has lost the file too.
          const isLost = await files(driver, key).then((bytes) => !bytes, () => false);
          return isLost ? this.note(LOST_FILES) : this.problem('missing', file);
        }
        const bytes = await this.options.store.read(file);
        if (!bytes || hashOf(bytes) !== known.sha256) this.problem('different', file);
        return;
      }
      if (known) return;
      try {
        const bytes = await files(driver, key);
        if (!bytes) return this.note(LOST_FILES);
        const hash = hashOf(bytes);
        if (sha256 && sha256 !== hash) return this.problem('file_damaged', file);
        await this.options.store.write(file, bytes);
        await ledger.insertOne({ _id: file, size: bytes.length, sha256: hash });
        here.set(file, { _id: file, size: bytes.length, sha256: hash });
      } catch (error: any) {
        this.problem('file_not_copied', `${file} (${error?.message})`);
      }
    });
    return new Set(here.keys());
  }

  private async messages(scope: Old, copied: Set<string>): Promise<void> {
    const files = new Map<string, Old>();
    for await (const media of this.options.source.read('media', scope, ['mimeType', 'fileName', 'status'])) files.set(idOf(media._id), media);
    await this.stream('messages', scope, async (part) => {
      const docs: Doc[] = [];
      for (const message of part) {
        const conversation_id = this.conversationIds.get(idOf(message.conversationId));
        if (!conversation_id) this.note('messages of groups or missing conversations');
        else if (HIDDEN_TYPES.includes(message.type) && !message.revokedAt) this.note('reactions, votes and notices of WhatsApp');
        else {
          const media = message.mediaId ? files.get(idOf(message.mediaId)) : undefined;
          const values = messageOf(message, media, Boolean(media && media.status === 'ready' && copied.has(mediaPath(mediaFileOf(media)))));
          if (values.media_state === 'failed') this.note('messages whose file is missing');
          if (values.error === NOT_SENT) this.note('messages that were waiting to be sent, now marked as failed');
          docs.push([idOf(message._id), { tenant_id: this.tenantId, conversation_id, ...values }]);
        }
      }
      await this.put(Message, docs);
    });
  }

  private async leadsAndNotes(): Promise<void> {
    const leads: Doc[] = [];
    const notes: Doc[] = [];
    for (const lead of this.leads.values()) {
      const id = this.leadId(lead);
      const { person, domain, followUps } = lead;
      const next = followUps.filter(({ status }) => status === 'open').sort((a, b) => a.dueAt - b.dueAt)[0];
      const owner = next?.ownerUserId ?? person.contacts.find(({ ownerUserId }) => ownerUserId)?.ownerUserId ?? followUps.at(-1)?.ownerUserId;
      const reminded = next?.reminderNotification;
      const created_at = earliest([...person.contacts, ...followUps].map(({ createdAt }) => createdAt));
      leads.push([id, {
        tenant_id: this.tenantId, domain_id: domain, customer_id: person.id, assigned_to: this.user(owner), source: 'WhatsApp',
        follow_up_at: next?.dueAt ?? null, reminder_note: cut(next?.note, 500),
        reminder_sent_at: reminded?.notifiedAt && +reminded.dueAt === +next!.dueAt ? reminded.notifiedAt : null, created_at,
      }]);
      const note = (noteId: string, author: unknown, content: string, at: Date) =>
        notes.push([noteId, { tenant_id: this.tenantId, lead_id: id, author_id: this.user(author), type: LeadNoteType.GENERAL, content, created_at: at }]);
      for (const followUp of followUps) note(idOf(followUp._id), followUp.createdByUserId, followUpText(followUp), followUp.createdAt);
      const details = person.contacts.map(detailsOf).filter(Boolean).join('\n');
      if (details) note(derivedId('details', id), null, details, created_at);
    }
    await this.putAll(Lead, leads);
    await this.putAll(LeadNote, notes);
  }

  private async directories(scope: Old): Promise<void> {
    for (const [collection, kind, name, detail] of [
      ['companies', DirectoryKind.COMPANY, 'companyName', 'sector'],
      ['individuals', DirectoryKind.INDIVIDUAL, 'fullName', 'service'],
    ] as const)
      await this.stream(collection, scope, (part) => this.put(DirectoryRecord, part.map((record): Doc => [idOf(record._id), {
        tenant_id: this.tenantId, kind, domain_id: this.domainOf(idOf(record.accountId)), name: record[name], country: cut(record.country, 100),
        detail: cut(record[detail], 120), whatsapp: whatsappOf(record), email: cut(record.normalizedEmail ?? record.email?.toLowerCase(), 254),
        notes: cut(record.notes, 1000), owner_id: this.user(record.ownerUserId), source_name: cut(record.sourceName, 255),
        created_at: record.createdAt, updated_at: record.updatedAt,
      }])));
  }

  private async emails(scope: Old, copied: Set<string>): Promise<void> {
    const domain_id = this.domainNamed(this.choices.mailbox_domain);
    const mailboxes = await this.options.source.all('email_mailboxes', scope);
    await this.put(EmailMailbox, mailboxes.map((mailbox): Doc => [idOf(mailbox._id), {
      tenant_id: this.tenantId, domain_id, imap_host: mailbox.host, imap_port: mailbox.imapPort, smtp_host: mailbox.smtpHost,
      smtp_port: mailbox.smtpPort, username: mailbox.username, password: this.mailPassword(mailbox.passwordEnc), from_name: mailbox.fromName ?? null,
      from_address: cleanAddress(mailbox.fromAddress), is_active: false, created_at: mailbox.createdAt,
    }]), true);
    if (this.mode === 'copy')
      for (const { _id, activatedAt, uidValidity, lastUid } of mailboxes)
        // Its position moves on with every copy; the rest of its settings is left alone.
        await this.options.database.modelOf(EmailMailbox).collection.updateOne({ _id, is_active: false }, {
          $set: { activated_at: activatedAt ?? null, uid_validity: uidValidity ?? null, last_uid: lastUid ?? 0 },
        });

    await this.stream('email_messages', scope, (part) => this.put(EmailMessage, part.map((email): Doc => {
      const isOut = email.direction === 'out';
      const isWaiting = ['queued', 'sending'].includes(email.status);
      if (isWaiting) this.note('e-mails that were waiting to be sent, now marked as failed');
      const attachments = ((email.attachments ?? []) as Old[]).filter((file) => copied.has(attachmentFileOf(file)));
      const source = email.sourceStorageKey ? sourceFileOf(email) : null;
      return [idOf(email._id), {
        tenant_id: this.tenantId, domain_id, mailbox_id: idOf(email.mailboxId),
        // The same key that v2 gives this e-mail, so that reading it again does not add it twice.
        key: isOut ? `reply:${email.clientMessageId ?? idOf(email._id)}` : (email.sourceHash ?? `old:${idOf(email._id)}`),
        direction: email.direction, customer_id: this.people.get(idOf(email.contactId))?.id ?? null, from_address: cleanAddress(email.fromEmail),
        from_name: cut(email.fromName, 200), to_addresses: email.toEmails ?? [], subject: email.subject ?? '', text: email.text ?? '',
        sent_at: email.timestamp, status: isWaiting ? 'failed' : email.status === 'delivery_unknown' ? 'unknown' : email.status,
        error: isWaiting ? NOT_SENT : null, message_id: email.messageId ?? null, source_file: source && copied.has(source) ? source : null,
        attachments: attachments.map((file) => ({ name: file.fileName, mime: file.mimeType, size: file.size, file: attachmentFileOf(file) })),
        reply_to_id: optionalId(email.inReplyToEmailMessageId), sent_by: this.user(email.sentByUserId), created_at: email.createdAt,
      }];
    })));
  }

  private mailPassword(encrypted: string): string {
    const { oldSecrets, newSecrets } = this.options;
    if (oldSecrets && newSecrets)
      try {
        return newSecrets.encrypt(oldSecrets.decrypt(encrypted));
      } catch {
        this.problem('mailbox_password_unreadable', 'OLD_ENCRYPTION_KEY');
      }
    else this.note('mailbox passwords to enter again');
    return 'none';
  }
}

const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const attachmentFileOf = ({ _id }: Old) => `emails/old-${idOf(_id)}`;
const sourceFileOf = ({ _id }: Old) => `emails/old-source-${idOf(_id)}`;
const earliest = (dates: (Date | undefined)[]): Date =>
  new Date(Math.min(...dates.map((date) => date?.getTime() ?? Infinity).filter(Number.isFinite), Date.now()));

/** Values as they are in the database, where IDs are objects. */
const comparable = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));

function whatsappOf({ normalizedWhatsApp, whatsapp }: Old): string | null {
  const digits = String(normalizedWhatsApp ?? '').replace(/\D/g, '');
  return digits ? `+${digits}` : cut(whatsapp, 50);
}

/** What employees wrote about a contact and v2 has no field for. */
function detailsOf({ tags, customFields, lifecycleStage }: Old): string {
  return [
    tags?.length ? `الوسوم: ${tags.join('، ')}` : '',
    lifecycleStage ? `المرحلة: ${lifecycleStage}` : '',
    ...Object.entries(customFields ?? {}).filter(([, value]) => value !== null && value !== '')
      .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`),
  ].filter(Boolean).join('\n');
}

const OUTCOMES: Record<string, string> = { contacted: 'تم التواصل', no_answer: 'لم يرد', closed: 'أُغلقت' };

function followUpText({ note, dueAt, status, outcome, ownerName }: Old): string {
  const due = (dueAt as Date).toISOString().slice(0, 16).replace('T', ' ');
  const state = status === 'open' ? 'مفتوحة' : `مكتملة${outcome ? ` (${OUTCOMES[outcome] ?? outcome})` : ''}`;
  return `متابعة: ${note}\nالموعد: ${due} (UTC)، الحالة: ${state}، المسؤول: ${ownerName}`;
}

async function inParallel<T>(items: T[], limit: number, work: (item: T) => Promise<unknown>): Promise<void> {
  const queue = items.values();
  await Promise.all(Array.from({ length: limit }, async () => {
    for (const item of queue) await work(item);
  }));
}
