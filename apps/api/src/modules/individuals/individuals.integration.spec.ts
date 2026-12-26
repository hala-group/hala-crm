import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { type Model, Types } from 'mongoose';
import { type AccountLevel, defineAbilityFor, featureFlagsSchema, type IndividualImportPreviewView, type Permission, SYSTEM_ROLES } from '@hala/shared';
import { runInTenant } from '../../common/tenant-context.js';
import { companySchema } from '../companies/company.schema.js';
import { type DirectoryRecord } from '../directory/directory.schema.js';
import { contactSchema } from '../inbox/inbox.schema.js';
import { MessagesService } from '../inbox/messages.service.js';
import { roleSchema, type RoleRecord } from '../roles/role.schema.js';
import { addIndividualPermissions } from '../tenants/bootstrap-tenant.js';
import { accountSchema } from '../whatsapp-accounts/account.schema.js';
import { individualImportBatchSchema, individualSchema } from './individual.schema.js';
import { IndividualsService } from './individuals.service.js';

const id = () => new Types.ObjectId().toString();

describe('individuals directory', () => {
  const tenantId = id(); const otherTenantId = id(); const userId = id();
  const account = id(); const hiddenAccount = id();
  const record = vi.fn(async () => undefined);
  const flags = vi.fn(() => featureFlagsSchema.parse({ 'individuals-import': { enabled: true } }));
  let mongo: MongoMemoryServer; let connection: mongoose.Connection;
  let individuals: Model<DirectoryRecord>; let companies: Model<DirectoryRecord>; let service: IndividualsService;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    connection = await mongoose.createConnection(mongo.getUri()).asPromise();
    individuals = connection.model<DirectoryRecord>('Individual', individualSchema);
    companies = connection.model<DirectoryRecord>('Company', companySchema);
    service = Object.create(IndividualsService.prototype) as IndividualsService;
    Reflect.set(service, 'records', individuals);
    Reflect.set(service, 'batches', connection.model('IndividualImportBatch', individualImportBatchSchema));
    Reflect.set(service, 'accounts', connection.model('WhatsAppAccount', accountSchema));
    Reflect.set(service, 'audit', { record });
    Reflect.set(service, 'resolveOwner', async () => ({ _id: userId, name: 'Owner' }));
    Reflect.set(service, 'config', { get: flags });
    await connection.collection('whatsapp_accounts').insertMany([account, hiddenAccount].map(accountId => ({
      _id: new Types.ObjectId(accountId), tenantId: new Types.ObjectId(tenantId), label: accountId })));
  }, 120_000);
  afterAll(async () => { await connection?.close(); await mongo?.stop(); });
  beforeEach(async () => {
    await Promise.all(['individuals', 'companies', 'individual_import_batches', 'contacts'].map(name => connection.collection(name).deleteMany({})));
    record.mockClear();
  });

  const user = (permissions: readonly Permission[] = SYSTEM_ROLES.supervisor.concat('individuals:delete'), level: AccountLevel = 'manage') => ({
    id: userId, tenantId, ability: defineAbilityFor({ id: userId, tenantId }, { permissions }, [{ accountId: account, level }]) });
  const add = async (fullName: string, extra: Partial<Record<keyof DirectoryRecord, unknown>> = {}, tenant = tenantId) =>
    (await runInTenant(tenant, () => individuals.create({ tenantId: tenant, accountId: account, fullName, normalizedName: fullName,
      importBatchId: id(), importRowNumber: 2, ...extra } as never)))._id.toString();
  const header = 'name,phone,email,country,service';
  const mapping = { fullName: 0, whatsapp: 1, email: 2, country: 3, service: 4 };
  const preview = (rows: string[], columns: object = mapping) => runInTenant(tenantId, () =>
    service.preview(user(), account, 'people.csv', Buffer.from([header, ...rows].join('\n')), columns)) as Promise<IndividualImportPreviewView>;
  const commit = (batchId: string, decisions: object[]) => runInTenant(tenantId, () =>
    service.commit(user(), batchId, { decisions, assignment: { ownerUserIds: [userId] } }));
  const stored = () => connection.collection('individuals').find().sort({ fullName: 1 }).toArray();

  it('needs a name and a way to reach the person, but not a country', async () => {
    const result = await preview(['Ali,+201000000001,,,Visa', 'Mona,,mona@example.test,Egypt,', 'Nobody,,,Egypt,', ',+201000000003,,,', 'Local,0100000004,,,']);
    expect(result.rows.map(row => row.status)).toEqual(['new', 'new', 'invalid', 'invalid', 'invalid']);
    expect(result.rows[2]!.reason).toBe('يلزم رقم واتساب أو بريد إلكتروني');
    await commit(result.batchId, [2, 3, 4, 5, 6].map(rowNumber => ({ rowNumber, action: rowNumber < 4 ? 'create' : 'ignore' })));
    expect(await stored()).toMatchObject([{ fullName: 'Ali', service: 'Visa', normalizedWhatsApp: '+201000000001', ownerName: 'Owner' }, { fullName: 'Mona' }]);
    const list = await runInTenant(tenantId, () => service.list(user(), { accountId: account, q: 'visa' }));
    expect(list).toMatchObject({ total: 1, countries: ['Egypt'], items: [{ fullName: 'Ali', service: 'Visa', canStartChat: true }] });
  });

  it('matches people by phone or email, never by name', async () => {
    const saved = await add('Ali Hassan', { country: 'Egypt', normalizedCountry: 'egypt', whatsapp: '+201000000001', normalizedWhatsApp: '+201000000001' });
    const result = await preview(['Ali Hassan,+201000000009,,Egypt,', 'Ali H.,00201000000001,ali@example.test,,Work visa', 'Again,+201000000009,,,']);
    expect(result.rows.map(row => row.status)).toEqual(['new', 'duplicate', 'duplicate']);
    expect(result.rows[1]!.candidates).toMatchObject([{ individual: { _id: saved, fullName: 'Ali Hassan' } }]);
    expect(result.rows[1]!.candidates[0]!.differences.map(item => item.field)).toEqual(['الاسم', 'واتساب', 'البريد', 'الخدمة المطلوبة']);
    const done = await commit(result.batchId, [{ rowNumber: 2, action: 'create' },
      { rowNumber: 3, action: 'update', matchIndividualId: saved }, { rowNumber: 4, action: 'ignore' }]);
    expect(done.result).toMatchObject({ created: 1, updated: 1, ignored: 1 });
    // A blank cell in the file keeps the saved country.
    expect(await stored()).toMatchObject([{ fullName: 'Ali H.', country: 'Egypt', service: 'Work visa', normalizedEmail: 'ali@example.test' }, { fullName: 'Ali Hassan' }]);
    expect(record.mock.calls.map(call => (call as unknown[])[1])).toEqual(['individual.import.start', 'individual.import.commit']);
  });

  it('repeats a commit without adding anyone twice', async () => {
    const { batchId } = await preview(['Ali,+201000000001,,,']);
    for (let attempt = 0; attempt < 2; attempt++) expect(await commit(batchId, [{ rowNumber: 2, action: 'create' }])).toMatchObject({ status: 'committed' });
    expect(await stored()).toHaveLength(1);
  });

  it('refuses a file without a phone or email column', async () => {
    await expect(preview(['Ali,+201000000001,,,'], { fullName: 0, country: 3 })).rejects.toThrow();
  });

  it('keeps numbers, tenants, owners and the companies permissions apart', async () => {
    const hidden = await add('Hidden', { accountId: hiddenAccount }); const foreign = await add('Foreign', {}, otherTenantId);
    await add('Unseen'); await add('Mine', { ownerUserId: userId });
    const list = (principal = user(), accountId = account) => runInTenant(tenantId, () => service.list(principal, { accountId }));
    const remove = (input: object, principal = user()) => runInTenant(tenantId, () => service.remove(principal, { accountId: account, ...input }));
    expect((await list()).items.map(item => item.fullName).sort()).toEqual(['Mine', 'Unseen']);
    expect((await list(user(['accounts:read', 'individuals:read']))).items.map(item => item.fullName)).toEqual(['Mine']);
    await expect(list(user(), hiddenAccount)).rejects.toMatchObject({ status: 403 });
    const companiesOnly = user(['accounts:read', 'companies:read', 'companies:read_all', 'companies:delete']);
    await expect(list(companiesOnly)).rejects.toMatchObject({ status: 403 });
    for (const target of [hidden, foreign]) await expect(remove({ individualIds: [target], expectedCount: 1 })).rejects.toMatchObject({ status: 409 });
    await expect(remove({ filter: {}, expectedCount: 2 }, user(SYSTEM_ROLES.supervisor))).rejects.toMatchObject({ status: 403 });
    expect(await remove({ filter: {}, expectedCount: 2 })).toEqual({ deleted: 2 });
    expect((await stored()).map(item => item['fullName'])).toEqual(['Foreign', 'Hidden']);
  });

  it('answers nothing while its flag is off, even when companies are on', async () => {
    flags.mockReturnValueOnce(featureFlagsSchema.parse({ 'companies-import': { enabled: true } }));
    await expect(runInTenant(tenantId, () => service.list(user(), { accountId: account }))).rejects.toMatchObject({ status: 404 });
  });

  it('copies details to a contact only when one record has the number', async () => {
    const contacts = connection.model('Contact', contactSchema);
    const messages = Object.create(MessagesService.prototype) as MessagesService;
    for (const [key, value] of Object.entries({ contacts, companies, individuals, audit: { record } })) Reflect.set(messages, key, value);
    const link = async (phone: string) => {
      const contact = await runInTenant(tenantId, () => contacts.create({ tenantId, waId: `${phone.slice(1)}@s.whatsapp.net`, phoneE164: phone } as never));
      const result = await runInTenant(tenantId, () => (messages as unknown as { applyDirectoryDetails(...input: unknown[]): Promise<unknown> })
        .applyDirectoryDetails(user(), account, contact));
      return { result, contact: await connection.collection('contacts').findOne({ _id: contact._id }) };
    };
    const phones = ['+201000000001', '+201000000002'] as const;
    for (const phone of phones) await add(`Person ${phone}`, { normalizedWhatsApp: phone, normalizedEmail: 'person@example.test', ownerUserId: userId, ownerName: 'Owner' });
    await runInTenant(tenantId, () => companies.create({ tenantId, accountId: account, companyName: 'Shared', normalizedName: 'shared', country: 'Egypt',
      normalizedCountry: 'egypt', normalizedWhatsApp: phones[1], importBatchId: id(), importRowNumber: 2 } as never));
    const single = await link(phones[0]);
    expect(single.result).toEqual({ ownedBySender: true });
    expect(single.contact).toMatchObject({ displayName: `Person ${phones[0]}`, emails: ['person@example.test'], ownerUserName: 'Owner' });
    expect(record).toHaveBeenCalledWith(userId, 'contact.individual.link', 'Contact', expect.any(String), expect.objectContaining({ individualId: expect.any(String) }));
    const both = await link(phones[1]);
    expect(both.result).toEqual({ ownedBySender: false });
    expect(both.contact?.['displayName']).toBeUndefined();
  });

  it('gives existing supervisors and agents their default permissions and leaves custom roles alone', async () => {
    const roles = connection.model<RoleRecord>('Role', roleSchema);
    const role = (key: string, isSystem = true) => ({ tenantId: new Types.ObjectId(tenantId), key, name: key, isSystem, permissions: ['accounts:read'] });
    await roles.collection.insertMany([role('supervisor'), role('agent'), role('viewer'), role('custom', false)]);
    expect(await addIndividualPermissions(roles)).toBe(2);
    expect(await addIndividualPermissions(roles)).toBe(0);
    const saved = await roles.collection.find().toArray();
    const permissions = Object.fromEntries(saved.map(item => [item['key'], item['permissions']]));
    expect(permissions).toEqual({ supervisor: ['accounts:read', 'individuals:read_all', 'individuals:import', 'individuals:assign', 'individuals:update'],
      agent: ['accounts:read', 'individuals:read'], viewer: ['accounts:read'], custom: ['accounts:read'] });
  });
});
