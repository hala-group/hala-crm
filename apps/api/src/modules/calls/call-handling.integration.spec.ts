import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { type Model, Types } from 'mongoose';
import { defineAbilityFor } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { runInTenant } from '../../common/tenant-context.js';
import { AuditService } from '../audit/audit.service.js';
import { AccountAccessService } from '../access/account-access.service.js';
import { callSchema, type CallRecord } from './call.schema.js';
import { CallsService } from './calls.service.js';

describe('manual call attribution integration', () => {
  let mongo: MongoMemoryServer;
  let connection: mongoose.Connection;
  let calls: Model<CallRecord>;
  const audit = { record: vi.fn(async () => undefined) } as unknown as AuditService;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    connection = await mongoose.createConnection(mongo.getUri()).asPromise();
    calls = connection.model<CallRecord>('ManualCallAttribution', callSchema);
  }, 120_000);

  afterAll(async () => { await connection?.close(); await mongo?.stop(); });

  function principal(tenantId: string, accountId: string, name: string, permissions: Principal['role']['permissions']): Principal {
    const id = new Types.ObjectId().toString();
    const role = { id: 'test-role', name: 'test', permissions };
    return { id, tenantId, name, role, accountMemberships: [{ accountId, level: 'view' }],
      email: `${id}@test.local`, status: 'active', ability: defineAbilityFor({ id, tenantId }, role, [{ accountId, level: 'view' }]) };
  }

  function service(tenantIds: string[], userIds: string[]): CallsService {
    const config = { get: () => ({ 'calls-manual-attribution': { enabled: true, tenantIds, userIds } }) };
    return new CallsService(calls, {} as never, {} as never, {} as AccountAccessService,
      audit, config as never);
  }

  it('keeps employee self-attestation and supervisor review tenant- and account-scoped and audited', async () => {
    const tenantId = new Types.ObjectId().toString();
    const accountId = new Types.ObjectId().toString();
    const contactId = new Types.ObjectId();
    const handler = principal(tenantId, accountId, 'موظف الاختبار', ['calls:read', 'calls:claim']);
    const reviewer = principal(tenantId, accountId, 'مشرف الاختبار', ['calls:read', 'calls:review']);
    const outsiderTenant = new Types.ObjectId().toString();
    const outsider = principal(outsiderTenant, accountId, 'خارج المؤسسة', ['calls:read', 'calls:claim']);
    const call = await runInTenant(tenantId, () => calls.create({
      tenantId, accountId, contactId, waCallId: `wa-${new Types.ObjectId()}`,
      direction: 'out', isVideo: false, status: 'ended', startedAt: new Date(), endedAt: new Date()
    }));
    const callsService = service([tenantId, outsiderTenant], [handler.id, reviewer.id, outsider.id]);

    const claim = await runInTenant(tenantId, () => callsService.claimManualHandling(handler, call.id));
    expect(claim).toMatchObject({ handlerUserId: handler.id, claimedByUserId: handler.id,
      handlerName: handler.name, claimedByName: handler.name, reviewStatus: 'pending' });
    expect(audit.record).toHaveBeenCalledWith(handler.id, 'call.handling.claim', 'Call', call.id,
      expect.objectContaining({ source: 'employee_self_attestation', reviewStatus: 'pending' }));

    await expect(runInTenant(outsiderTenant, () => callsService.claimManualHandling(outsider, call.id)))
      .rejects.toThrow('Call not found');
    await expect(runInTenant(tenantId, () => callsService.reviewManualHandling(
      principal(tenantId, accountId, 'مشرف غير مفعّل', ['calls:review']), call.id, claim.claimId, { status: 'approved' }
    ))).rejects.toThrow('Call attribution is not enabled');

    const reviewed = await runInTenant(tenantId, () => callsService.reviewManualHandling(
      reviewer, call.id, claim.claimId, { status: 'approved', note: 'تمت المراجعة' }
    ));
    expect(reviewed).toMatchObject({ reviewStatus: 'approved', reviewedByUserId: reviewer.id, reviewedByName: reviewer.name,
      reviewNote: 'تمت المراجعة' });
    expect(audit.record).toHaveBeenCalledWith(reviewer.id, 'call.handling.review', 'Call', call.id,
      expect.objectContaining({ reviewStatus: 'approved', claimId: claim.claimId }));

    const stored = await runInTenant(tenantId, () => calls.findById(call.id).lean().exec());
    expect(stored?.handlingAttributions).toHaveLength(1);
    expect(stored?.handlingAttributions?.[0]?.reviewedByUserId?.toString()).toBe(reviewer.id);
  });

  it('blocks self-review and prevents a second pending claim', async () => {
    const tenantId = new Types.ObjectId().toString();
    const accountId = new Types.ObjectId().toString();
    const principalWithBothActions = principal(tenantId, accountId, 'مشرف وموظف', ['calls:read', 'calls:claim', 'calls:review']);
    const call = await runInTenant(tenantId, () => calls.create({
      tenantId, accountId, contactId: new Types.ObjectId(), waCallId: `wa-${new Types.ObjectId()}`,
      direction: 'in', isVideo: false, status: 'ended', startedAt: new Date(), endedAt: new Date()
    }));
    const callsService = service([tenantId], [principalWithBothActions.id]);
    const claim = await runInTenant(tenantId, () => callsService.claimManualHandling(principalWithBothActions, call.id));
    await expect(runInTenant(tenantId, () => callsService.claimManualHandling(principalWithBothActions, call.id)))
      .rejects.toThrow('Call already has a pending or approved attribution');
    await expect(runInTenant(tenantId, () => callsService.reviewManualHandling(
      principalWithBothActions, call.id, claim.claimId, { status: 'approved' }
    ))).rejects.toThrow('A claimant cannot review their own call attribution');
  });
});
