import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { type Permission, defineAbilityFor, featureFlagsSchema } from '@hala/shared';
import { runInTenant } from '../../common/tenant-context.js';
import { followUpDailySummarySchema } from './follow-up-summary.schema.js';
import { followUpSchema } from './follow-up.schema.js';
import { FollowUpsController } from './follow-ups.controller.js';
import { FollowUpsService } from './follow-ups.service.js';

const id = () => new Types.ObjectId().toString();

describe('follow-up counts', () => {
  const tenantId = id(); const otherTenantId = id();
  const account = id(); const hiddenAccount = id();
  const manager = id(); const agent = id();
  let mongo: MongoMemoryServer;
  let connection: mongoose.Connection;
  let service: FollowUpsService;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T10:00:00Z') });
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    connection = await mongoose.createConnection(mongo.getUri()).asPromise();
    const followUps = connection.model('FollowUp', followUpSchema);
    service = Object.create(FollowUpsService.prototype) as FollowUpsService;
    Reflect.set(service, 'followUps', followUps);
    Reflect.set(service, 'summaries', connection.model('FollowUpDailySummary', followUpDailySummarySchema));
    Reflect.set(service, 'contacts', { find: () => ({ lean: async () => [] }) });
    Reflect.set(service, 'config', { get: () => featureFlagsSchema.parse({ 'follow-ups': { enabled: true } }) });

    const late = '2026-12-24T10:00:00Z'; const today = '2026-12-25T15:00:00Z'; const later = '2026-12-27T10:00:00Z';
    const add = (tenant: string, accountId: string, ownerUserId: string, dueAt: string, status = 'open') =>
      runInTenant(tenant, () => followUps.create({ tenantId: tenant, accountId, ownerUserId, dueAt, status,
        contactId: id(), createdByUserId: ownerUserId, ownerName: 'Owner', note: 'Call back' }));
    await add(tenantId, account, manager, late);
    await add(tenantId, account, agent, late);
    await add(tenantId, account, agent, today);
    await add(tenantId, account, agent, later);
    await add(tenantId, account, agent, late, 'completed');
    await add(tenantId, hiddenAccount, agent, late);
    await add(otherTenantId, account, manager, late);
  }, 120_000);
  afterAll(async () => { vi.useRealTimers(); await connection?.close(); await mongo?.stop(); });

  const user = (userId: string, permissions: Permission[]) => ({ id: userId, tenantId,
    ability: defineAbilityFor({ id: userId, tenantId }, { permissions }, [{ accountId: account, level: 'view' }]) });
  const read = async (principal: ReturnType<typeof user>) => runInTenant(tenantId, async () => {
    const counts = await new FollowUpsController(service).summary({ principal } as never);
    const today = await service.list(principal, { bucket: 'today' });
    const overdue = await service.list(principal, { bucket: 'overdue' });
    return { counts: [counts.todayCount, counts.overdueCount], lists: [today.length, overdue.length] };
  });

  it('match the lists for someone who sees the whole team, without hidden numbers or other tenants', async () => {
    expect(await read(user(manager, ['followups:read', 'followups:read_all']))).toEqual({ counts: [1, 2], lists: [1, 2] });
  });

  it('match the lists for someone who sees only their own', async () => {
    expect(await read(user(agent, ['followups:read']))).toEqual({ counts: [1, 1], lists: [1, 1] });
  });

  it('stay personal in the daily summary', async () => {
    const own = await runInTenant(tenantId, () => service.summary(user(manager, ['followups:read', 'followups:read_all'])));
    expect([own.todayCount, own.overdueCount]).toEqual([0, 1]);
  });
});
