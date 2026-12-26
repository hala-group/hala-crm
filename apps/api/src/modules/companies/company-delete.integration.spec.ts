import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { type Model, Types } from 'mongoose';
import { type AccountLevel, defineAbilityFor, featureFlagsSchema, type CompanyImportPreviewView, type Permission, SYSTEM_ROLES } from '@hala/shared';
import { runInTenant } from '../../common/tenant-context.js';
import { roleSchema, type RoleRecord } from '../roles/role.schema.js';
import { completeFullAccessRoles } from '../tenants/bootstrap-tenant.js';
import { accountSchema } from '../whatsapp-accounts/account.schema.js';
import { type DirectoryRecord } from '../directory/directory.schema.js';
import { companyImportBatchSchema, companySchema } from './company.schema.js';
import { CompaniesService } from './companies.service.js';

const id = () => new Types.ObjectId().toString();

describe('deleting companies', () => {
  const tenantId = id(); const otherTenantId = id(); const userId = id();
  const account = id(); const hiddenAccount = id();
  const record = vi.fn(async () => undefined);
  let mongo: MongoMemoryServer; let connection: mongoose.Connection;
  let companies: Model<DirectoryRecord>; let service: CompaniesService;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    connection = await mongoose.createConnection(mongo.getUri()).asPromise();
    companies = connection.model<DirectoryRecord>('Company', companySchema);
    service = Object.create(CompaniesService.prototype) as CompaniesService;
    Reflect.set(service, 'records', companies);
    Reflect.set(service, 'batches', connection.model('CompanyImportBatch', companyImportBatchSchema));
    Reflect.set(service, 'accounts', connection.model('WhatsAppAccount', accountSchema));
    Reflect.set(service, 'audit', { record });
    Reflect.set(service, 'resolveOwner', async () => ({ _id: userId, name: 'Owner' }));
    Reflect.set(service, 'config', { get: () => featureFlagsSchema.parse({ 'companies-import': { enabled: true } }) });
    await connection.collection('whatsapp_accounts').insertMany([account, hiddenAccount].map(accountId => ({
      _id: new Types.ObjectId(accountId), tenantId: new Types.ObjectId(tenantId), label: accountId })));
  }, 120_000);
  afterAll(async () => { await connection?.close(); await mongo?.stop(); });
  beforeEach(async () => { await companies.collection.deleteMany({}); record.mockClear(); });

  const add = async (companyName: string, country = 'مصر', accountId = account, tenant = tenantId, ownerUserId?: string) =>
    (await runInTenant(tenant, () => companies.create({ tenantId: tenant, accountId, companyName, normalizedName: companyName, country,
      normalizedCountry: country, ownerUserId, importBatchId: id(), importRowNumber: 2 } as never)))._id.toString();
  const user = (permissions: readonly Permission[] = SYSTEM_ROLES.supervisor.concat('companies:delete'), level: AccountLevel = 'manage') => ({
    id: userId, tenantId, ability: defineAbilityFor({ id: userId, tenantId }, { permissions }, [{ accountId: account, level }]) });
  const remove = (input: object, principal = user()) => runInTenant(tenantId, () => service.remove(principal, { accountId: account, ...input }));
  const names = async () => (await companies.collection.find().sort({ companyName: 1 }).toArray()).map(row => row['companyName']);

  it('removes the selected or filtered companies and records who did it', async () => {
    const first = await add('A'); await add('B'); await add('C', 'قطر');
    expect(await remove({ companyIds: [first], expectedCount: 1 })).toEqual({ deleted: 1 });
    expect(record).toHaveBeenCalledWith(userId, 'company.delete', 'WhatsAppAccount', account, { accountId: account, count: 1, companyNames: ['A'] });
    expect(await remove({ filter: { country: 'قطر' }, expectedCount: 1 })).toEqual({ deleted: 1 });
    expect(await names()).toEqual(['B']);
  });

  it('never reaches other numbers, other tenants or companies the user cannot see', async () => {
    const hidden = await add('Hidden', 'مصر', hiddenAccount); const foreign = await add('Foreign', 'مصر', account, otherTenantId);
    const unseen = await add('Unseen'); await add('Mine', 'مصر', account, tenantId, userId);
    for (const companyId of [hidden, foreign]) await expect(remove({ companyIds: [companyId], expectedCount: 1 })).rejects.toMatchObject({ status: 409 });
    await expect(remove({ accountId: hiddenAccount, companyIds: [hidden], expectedCount: 1 })).rejects.toMatchObject({ status: 403 });
    const ownOnly = user(['accounts:read', 'companies:read', 'companies:delete']);
    await expect(remove({ companyIds: [unseen], expectedCount: 1 }, ownOnly)).rejects.toMatchObject({ status: 409 });
    expect(await remove({ filter: {}, expectedCount: 1 }, ownOnly)).toEqual({ deleted: 1 });
    expect(await names()).toEqual(['Foreign', 'Hidden', 'Unseen']);
  });

  it('needs the permission, manage access and the confirmed count', async () => {
    const company = await add('A'); await add('B');
    const input = { companyIds: [company], expectedCount: 1 };
    await expect(remove(input, user(SYSTEM_ROLES.supervisor))).rejects.toMatchObject({ status: 403 });
    await expect(remove(input, user(undefined, 'reply'))).rejects.toMatchObject({ status: 403 });
    await expect(remove({ filter: {}, expectedCount: 1 })).rejects.toMatchObject({ status: 409 });
    expect(await names()).toEqual(['A', 'B']);
    expect(record).not.toHaveBeenCalled();
  });

  it('lets the same file be imported again after its companies are deleted', async () => {
    const file = Buffer.from('name,country\nA,Egypt\nB,Egypt\n');
    const preview = () => runInTenant(tenantId, () => service.preview(user(), account, 'a.csv', file, { companyName: 0, country: 1 })) as Promise<CompanyImportPreviewView>;
    const first = await preview();
    const commit = (batchId: string) => runInTenant(tenantId, () => service.commit(user(), batchId, {
      decisions: [2, 3].map(rowNumber => ({ rowNumber, action: 'create' })), assignment: { ownerUserIds: [userId] } }));
    await commit(first.batchId);
    expect(await preview()).toMatchObject({ batchId: first.batchId, status: 'committed' });
    await remove({ filter: {}, expectedCount: 2 });
    const again = await preview();
    expect(again).toMatchObject({ status: 'preview', counts: { new: 2 } });
    await commit(again.batchId);
    expect(await names()).toEqual(['A', 'B']);
  });

  it('gives existing owner and admin roles the new permission, and nobody else', async () => {
    const roles = connection.model<RoleRecord>('Role', roleSchema);
    const role = (key: string, isSystem = true) => ({ tenantId: new Types.ObjectId(tenantId), key, name: key, isSystem, permissions: ['companies:read'] });
    await roles.collection.insertMany([role('owner'), role('admin'), role('supervisor'), { ...role('owner', false), key: 'custom', name: 'custom' }]);
    expect(await completeFullAccessRoles(roles)).toBe(2);
    expect(await completeFullAccessRoles(roles)).toBe(0);
    const stored = await roles.collection.find({ permissions: 'companies:delete' }).toArray();
    expect(stored.map(item => item['key']).sort()).toEqual(['admin', 'owner']);
    expect([...stored[0]!['permissions']].sort()).toEqual([...SYSTEM_ROLES.owner].sort());
  });
});
