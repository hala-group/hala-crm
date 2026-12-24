import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { accessibleBy } from '@casl/mongoose';
import { randomUUID } from 'node:crypto';
import { defineAbilityFor, isFeatureEnabled, isPermission, type CallHandlingAttributionView, type CallView,
  type FeatureFlags, type HalaAbility, type Permission } from '@hala/shared';
import { Types, type Model } from 'mongoose';
import { runInTenant } from '../../common/tenant-context.js';
import { type Principal } from '../../common/auth.types.js';
import { AccountAccessService } from '../access/account-access.service.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type ContactRecord, type ConversationRecord } from '../inbox/inbox.schema.js';
import { type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';
import { AuditService } from '../audit/audit.service.js';
import { type CallHandlingAttributionRecord, type CallRecord } from './call.schema.js';
import { type CallHandlingReviewInput } from '@hala/shared';

type CallAction = 'read' | 'claim' | 'review';
type CallDocument = CallRecord & { _id: Types.ObjectId };

function callHandlingView(record: CallHandlingAttributionRecord): CallHandlingAttributionView {
  return {
    claimId: record.claimId,
    handlerUserId: record.handlerUserId.toString(),
    handlerName: record.handlerName,
    claimedByUserId: record.claimedByUserId.toString(),
    claimedByName: record.claimedByName,
    claimedAt: record.claimedAt instanceof Date ? record.claimedAt.toISOString() : String(record.claimedAt),
    reviewStatus: record.reviewStatus,
    reviewedByUserId: record.reviewedByUserId?.toString(),
    reviewedByName: record.reviewedByName,
    reviewedAt: record.reviewedAt instanceof Date ? record.reviewedAt.toISOString() :
      record.reviewedAt ? String(record.reviewedAt) : undefined,
    reviewNote: record.reviewNote
  };
}

@Injectable()
export class CallsService {
  constructor(
    @InjectModel('Call') private readonly calls: Model<CallRecord>,
    @InjectModel('User') private readonly users: Model<UserRecord>,
    @InjectModel('Role') private readonly roles: Model<RoleRecord>,
    @Inject(AccountAccessService) private readonly access: AccountAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Optional() @InjectModel('Contact') private readonly contacts?: Model<ContactRecord>,
    @Optional() @InjectModel('WhatsAppAccount') private readonly accounts?: Model<WhatsAppAccountRecord>,
    @Optional() @InjectModel('Conversation') private readonly conversations?: Model<ConversationRecord>
  ) {}

  private manualAttributionEnabled(principal: Principal): boolean {
    const flags = this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {};
    return isFeatureEnabled(flags, 'calls-manual-attribution', {
      tenantId: principal.tenantId, userId: principal.id
    });
  }

  private callScope(principal: Principal, action: CallAction, callId: string) {
    return { $and: [{ _id: new Types.ObjectId(callId) }, accessibleBy(principal.ability, action).ofType('Call')] };
  }

  private callView(call: CallDocument, principal: Principal, extra: Record<string, unknown> = {}): CallView {
    return {
      ...call,
      ...extra,
      _id: call._id.toString(),
      accountId: call.accountId.toString(),
      contactId: call.contactId?.toString(),
      startedAt: call.startedAt instanceof Date ? call.startedAt.toISOString() : String(call.startedAt),
      endedAt: call.endedAt instanceof Date ? call.endedAt.toISOString() :
        call.endedAt ? String(call.endedAt) : undefined,
      manualAttributionEnabled: this.manualAttributionEnabled(principal),
      handlingAttributions: call.handlingAttributions?.map(callHandlingView)
    } as CallView;
  }

  private requireManualAttribution(principal: Principal): void {
    if (!this.manualAttributionEnabled(principal)) throw new NotFoundException('Call attribution is not enabled');
  }

  async list(principal: Principal): Promise<CallView[]> {
    const records = await this.calls
      .find({ $and: [accessibleBy(principal.ability, 'read').ofType('Call')] })
      .sort({ startedAt: -1 })
      .limit(100)
      .lean();

    if (!records.length) return [];
    if (!this.contacts || !this.accounts) return records.map(call => this.callView(call as CallDocument, principal));

    const contactIds = [...new Set(records.map(r => r.contactId?.toString()).filter(Boolean))].map(id => new Types.ObjectId(id));
    const accountIds = [...new Set(records.map(r => r.accountId?.toString()).filter(Boolean))].map(id => new Types.ObjectId(id));

    const [contactList, accountList, convList] = await Promise.all([
      contactIds.length ? this.contacts.find({ _id: { $in: contactIds } }).lean() : Promise.resolve([]),
      accountIds.length ? this.accounts.find({ _id: { $in: accountIds } }).lean() : Promise.resolve([]),
      (this.conversations && accountIds.length && contactIds.length)
        ? this.conversations.find({ accountId: { $in: accountIds }, contactId: { $in: contactIds } }).select('_id accountId contactId').lean()
        : Promise.resolve([])
    ]);

    const contactMap = new Map(contactList.map(c => [c._id.toString(), c]));
    const accountMap = new Map(accountList.map(a => [a._id.toString(), a]));
    const convMap = new Map(convList.map(c => [`${c.accountId.toString()}_${c.contactId.toString()}`, c._id.toString()]));

    return records.map(call => {
      const contact = call.contactId ? contactMap.get(call.contactId.toString()) : undefined;
      const account = call.accountId ? accountMap.get(call.accountId.toString()) : undefined;
      const convId = (call.accountId && call.contactId)
        ? convMap.get(`${call.accountId.toString()}_${call.contactId.toString()}`)
        : undefined;

      return this.callView(call as CallDocument, principal, {
        contact: contact ? {
          _id: contact._id.toString(),
          displayName: contact.displayName,
          pushName: contact.pushName,
          phoneE164: contact.phoneE164,
          waId: contact.waId,
          avatarUrl: contact.avatarUrl
        } : undefined,
        account: account ? {
          _id: account._id.toString(),
          label: account.label,
          phoneNumber: account.phoneNumber,
          color: account.color
        } : undefined,
        conversationId: convId
      });
    });
  }

  async claimManualHandling(principal: Principal, callId: string): Promise<CallHandlingAttributionView> {
    this.requireManualAttribution(principal);
    const scope = this.callScope(principal, 'claim', callId);
    const call = await this.calls.findOne(scope).lean();
    if (!call) throw new NotFoundException('Call not found');
    if (call.status !== 'ended') throw new ConflictException('Only completed calls can be attributed');
    const attributions = call.handlingAttributions ?? [];
    if (attributions.some(item => item.reviewStatus !== 'rejected')) {
      throw new ConflictException('Call already has a pending or approved attribution');
    }

    const claimedAt = new Date();
    const claim: CallHandlingAttributionRecord = {
      claimId: randomUUID(),
      handlerUserId: new Types.ObjectId(principal.id),
      handlerName: principal.name,
      claimedByUserId: new Types.ObjectId(principal.id),
      claimedByName: principal.name,
      claimedAt,
      reviewStatus: 'pending'
    };
    const updated = await this.calls.findOneAndUpdate({ $and: [scope, { status: 'ended' }, {
      handlingAttributions: { $not: { $elemMatch: { reviewStatus: { $in: ['pending', 'approved'] } } } }
    }] }, { $push: { handlingAttributions: claim } }, { returnDocument: 'after', runValidators: true }).lean();
    if (!updated) throw new ConflictException('Call attribution changed; refresh and try again');

    await this.audit.record(principal.id, 'call.handling.claim', 'Call', callId, {
      accountId: call.accountId.toString(), claimId: claim.claimId, handlerUserId: principal.id,
      source: 'employee_self_attestation', reviewStatus: 'pending'
    });
    return callHandlingView(claim);
  }

  async reviewManualHandling(principal: Principal, callId: string, claimId: string,
    input: CallHandlingReviewInput): Promise<CallHandlingAttributionView> {
    this.requireManualAttribution(principal);
    const scope = this.callScope(principal, 'review', callId);
    const call = await this.calls.findOne({ $and: [scope,
      { handlingAttributions: { $elemMatch: { claimId, reviewStatus: 'pending' } } }
    ] }).lean();
    if (!call) throw new NotFoundException('Pending call attribution not found');
    const claim = call.handlingAttributions?.find(item => item.claimId === claimId && item.reviewStatus === 'pending');
    if (!claim) throw new NotFoundException('Pending call attribution not found');
    if (claim.claimedByUserId.toString() === principal.id) {
      throw new ForbiddenException('A claimant cannot review their own call attribution');
    }

    const reviewedAt = new Date();
    const note = input.note?.trim() || undefined;
    const updated = await this.calls.findOneAndUpdate({ $and: [scope,
      { handlingAttributions: { $elemMatch: { claimId, reviewStatus: 'pending' } } }
    ] }, { $set: {
      'handlingAttributions.$[claim].reviewStatus': input.status,
      'handlingAttributions.$[claim].reviewedByUserId': new Types.ObjectId(principal.id),
      'handlingAttributions.$[claim].reviewedByName': principal.name,
      'handlingAttributions.$[claim].reviewedAt': reviewedAt,
      'handlingAttributions.$[claim].reviewNote': note
    } }, { returnDocument: 'after', runValidators: true, arrayFilters: [{ 'claim.claimId': claimId, 'claim.reviewStatus': 'pending' }] }).lean();
    const reviewedClaim = updated?.handlingAttributions?.find(item => item.claimId === claimId);
    if (!updated || !reviewedClaim) throw new ConflictException('Attribution was reviewed by another supervisor');

    await this.audit.record(principal.id, 'call.handling.review', 'Call', callId, {
      accountId: call.accountId.toString(), claimId, handlerUserId: claim.handlerUserId.toString(),
      reviewStatus: input.status
    });
    return callHandlingView(reviewedClaim);
  }

  async canReadForUser(tenantId: string, userId: string, callId: string): Promise<boolean> {
    return runInTenant(tenantId, async () => {
      const user = await this.users.findById(userId).lean();
      if (!user) return false;
      const role = await this.roles.findById(user.roleId).lean();
      if (!role) return false;
      const permissions = role.permissions.filter(isPermission) as Permission[];
      const resolved = await this.access.resolve(tenantId, userId, permissions);
      const memberships = [...resolved.accounts].map(([accountId, level]) => ({ accountId, level }));
      const ability: HalaAbility = defineAbilityFor(
        { id: userId, tenantId }, { permissions }, memberships
      );
      return Boolean(await this.calls.exists({
        $and: [{ _id: callId }, accessibleBy(ability, 'read').ofType('Call')]
      }));
    });
  }
}
