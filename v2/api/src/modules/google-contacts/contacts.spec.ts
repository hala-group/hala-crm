import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { googleContactsServer } from '../../../test/support/google-contacts';
import { SecretBox } from '../../common/utils/secret-box.util';
import { runAsSystem } from '../../database';
import { Customer } from '../customers/entities/customer.entity';
import { Domain } from '../domains/entities/domain.entity';
import { DriveConnection } from '../drive/entities/drive.entities';
import { ContactSyncService } from './contact-sync.service';
import { GoogleContact, GoogleContactLabel } from './google-contact.entities';

describe('customers in Google Contacts', () => {
  let db: TestDatabase;
  let google: Awaited<ReturnType<typeof googleContactsServer>>;
  let sync: ContactSyncService;
  let tenant_id: string;
  let connection: DriveConnection;
  let travel: Domain;
  let config: ConfigService;
  const key = randomBytes(32).toString('base64');

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  beforeEach(async () => {
    google = await googleContactsServer();
    const settings: Record<string, string> = { GOOGLE_DRIVE_CLIENT_ID: 'id', GOOGLE_DRIVE_CLIENT_SECRET: 'secret', WHATSAPP_ENCRYPTION_KEY: key };
    config = { get: (name: string) => settings[name] } as unknown as ConfigService;
    sync = service();
    tenant_id = (await db.tenant()).id;
    travel = await db.save(Domain, { tenant_id, name: 'السفر' });
    connection = await connect();
  });
  afterEach(async () => {
    await google.close();
    await runAsSystem(async () => await db.repository(DriveConnection).model.deleteMany({}));
  });
  afterAll(() => db?.close());

  const service = () => new ContactSyncService(
    db.repository(DriveConnection), db.repository(GoogleContact), db.repository(GoogleContactLabel), db.repository(Customer), db.repository(Domain),
    google.client(config), config,
  );
  const connect = () => db.save(DriveConnection, {
    tenant_id, google_email: 'company@gmail.test', refresh_token: new SecretBox(key).encrypt('refresh'), has_contacts: true,
  });
  const round = () => sync.syncOne(connection.id);
  const status = () => db.repository(DriveConnection).findOne({ where: { id: connection.id, tenant_id } });
  const customer = (values: Partial<Customer> = {}) =>
    db.customer(tenant_id, { name: 'لينا', phone: '+201000000001', email: 'Lina@customer.test', domain_ids: [travel.id], ...values });
  const change = (id: string, values: Partial<Customer>) => db.repository(Customer).update({ id, tenant_id }, values);
  const shown = () => google.people().map(({ names, phoneNumbers, emailAddresses, labels }) => ({
    name: names?.[0]?.givenName, phones: phoneNumbers?.map(({ value }) => value), emails: emailAddresses?.map(({ value }) => value), labels,
  }));

  it('adds every customer once, with the names of their domains as labels', async () => {
    const visas = await db.save(Domain, { tenant_id, name: 'التأشيرات' });
    await customer({ domain_ids: [travel.id, visas.id] });
    await customer({ name: 'عمر', phone: '+201000000002', email: null });
    await customer({ name: 'of another company', phone: '+1', tenant_id: (await db.tenant()).id, domain_ids: [] } as Partial<Customer>).catch(() => undefined);
    await round();
    await round();
    expect(shown().filter(({ name }) => name !== 'of another company')).toEqual([
      { name: 'لينا', phones: ['+201000000001'], emails: ['lina@customer.test'], labels: expect.arrayContaining(['myContacts', 'السفر', 'التأشيرات']) },
      { name: 'عمر', phones: ['+201000000002'], emails: [], labels: ['myContacts', 'السفر'] },
    ]);
    expect(await status()).toMatchObject({ contacts_problem: null, contacts_synced_at: expect.any(Date), contacts_lease_until: null });
    // Nothing changed, so nothing is asked.
    const before = google.state.requests.length;
    await round();
    expect(google.state.requests).toHaveLength(before);
  });

  it('replaces only what changed in the CRM, and keeps what people did at Google', async () => {
    const { id } = await customer();
    await round();
    const [person] = google.people();
    google.edit(person.resourceName, { names: [{ givenName: 'لينا من دبي' }], phoneNumbers: [...person.phoneNumbers!, { value: '+9715000' }] }, 'العائلة');
    await change(id, { phone: '+201000000009' });
    await round();
    expect(shown()).toEqual([{
      name: 'لينا من دبي', phones: ['+9715000', '+201000000009'], emails: ['lina@customer.test'], labels: expect.arrayContaining(['السفر', 'العائلة']),
    }]);
    await change(id, { name: 'لينا أحمد', email: null });
    await round();
    expect(shown()).toMatchObject([{ name: 'لينا أحمد', emails: [] }]);
  });

  it('labels a contact that was already there instead of adding a second one, and never deletes it', async () => {
    google.add({ names: [{ givenName: 'Lina old friend' }], phoneNumbers: [{ value: '010 0000 0001', canonicalForm: '+201000000001' }] });
    const { id } = await customer();
    await round();
    expect(shown()).toEqual([{ name: 'Lina old friend', phones: ['010 0000 0001'], emails: ['lina@customer.test'], labels: ['myContacts', 'السفر'] }]);
    await db.repository(Customer).delete({ id, tenant_id });
    await round();
    expect(shown()).toMatchObject([{ name: 'Lina old friend', labels: ['myContacts'] }]);
  });

  it('deletes its own contact with the customer, and leaves alone what was deleted at Google', async () => {
    const lina = await customer();
    const omar = await customer({ name: 'عمر', phone: '+201000000002' });
    await round();
    await db.repository(Customer).delete({ id: lina.id, tenant_id });
    await round();
    expect(shown()).toMatchObject([{ name: 'عمر' }]);
    google.remove(google.people()[0].resourceName);
    await change(omar.id, { name: 'عمر علي' });
    await round();
    await change(omar.id, { name: 'عمر حسن' });
    await round();
    expect(shown()).toEqual([]);
  });

  it('makes none twice when an answer is lost, or after connecting again', async () => {
    await customer();
    google.state.losesAnswer = true;
    await round();
    expect((await status())!.contacts_problem).toBe('connection');
    await round();
    expect(shown()).toHaveLength(1);
    await db.repository(DriveConnection).delete({ id: connection.id, tenant_id });
    connection = await connect();
    await round();
    expect(shown()).toHaveLength(1);
    expect((await status())!.contacts_problem).toBeNull();
  });

  it('renames a label with its domain, and makes a deleted one again', async () => {
    await customer();
    await round();
    await db.repository(Domain).update({ id: travel.id, tenant_id }, { name: 'السياحة' });
    await round();
    expect(shown()[0].labels).toContain('السياحة');
    google.removeGroup('السياحة');
    await customer({ name: 'عمر', phone: '+201000000002' });
    await round();
    expect(shown().every(({ labels }) => labels.includes('السياحة'))).toBe(true);
  });

  it('goes on past a contact that Google refuses, waits when asked to, and says what is wrong', async () => {
    await customer({ name: 'refused' });
    await customer({ name: 'عمر', phone: '+201000000002' });
    await round();
    expect(shown().map(({ name }) => name)).toEqual(['عمر']);
    await customer({ name: 'سارة', phone: '+201000000003' });
    google.state.fail = { status: 429, reason: 'RATE_LIMIT_EXCEEDED' };
    await round();
    expect(await status()).toMatchObject({ contacts_problem: null, contacts_lease_until: null });
    google.state.fail = { status: 403, reason: 'SERVICE_DISABLED' };
    await round();
    expect((await status())!.contacts_problem).toBe('setup');
    await round();
    expect(shown()).toHaveLength(2);
    expect((await status())!.contacts_problem).toBeNull();
    // Turned off: nothing more is sent.
    await db.repository(DriveConnection).update({ id: connection.id, tenant_id }, { has_contacts: false });
    await customer({ name: 'later', phone: '+201000000004' });
    await round();
    expect(shown()).toHaveLength(2);
  });
});
