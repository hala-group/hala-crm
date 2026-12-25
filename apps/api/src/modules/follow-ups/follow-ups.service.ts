import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { accessibleBy } from '@casl/mongoose';
import { type Model, Types } from 'mongoose';
import { followUpCloseSchema, followUpCreateSchema, followUpListQuerySchema, followUpUpdateSchema } from '@hala/shared';
import { defineAbilityFor, isFeatureEnabled, isPermission, type FeatureFlags, subject, type FollowUpDailySummaryView,
  type FollowUpNotificationView, type FollowUpView } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { AuditService } from '../audit/audit.service.js';
import { type AccountMemberRecord } from '../whatsapp-accounts/account.schema.js';
import { type ContactRecord, type ConversationRecord } from '../inbox/inbox.schema.js';
import { type RoleRecord } from '../roles/role.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type FollowUpDailySummaryRecord } from './follow-up-summary.schema.js';
import { type FollowUpChangeRecord, type FollowUpRecord } from './follow-up.schema.js';

const BUSINESS_TIME_ZONE = 'Africa/Cairo';
type FollowUpPrincipal = Pick<Principal, 'id' | 'tenantId' | 'ability'>;
type FollowUpDocument = FollowUpRecord & { _id: Types.ObjectId };

function localDay(date: Date): { start: Date; end: Date; key: string } {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const values = (instant: Date) => Object.fromEntries(formatter.formatToParts(instant)
    .filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  const current = values(date);
  const y = current['year']!; const m = current['month']!; const d = current['day']!;
  const key = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const midnight = (year: number, month: number, day: number): Date => {
    let guess = Date.UTC(year, month - 1, day);
    const desired = guess;
    for (let attempt = 0; attempt < 4; attempt++) {
      const parts = values(new Date(guess));
      const observed = Date.UTC(parts['year']!, parts['month']! - 1, parts['day']!, parts['hour']!, parts['minute']!, parts['second']!);
      guess += desired - observed;
    }
    return new Date(guess);
  };
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return { start: midnight(y, m, d), end: midnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()), key };
}

function dateString(value: Date | string | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : String(value);
}

function toView(record: FollowUpDocument, contact?: ContactRecord, names?: Map<string, string>): FollowUpView {
  return {
    _id: record._id.toString(), tenantId: record.tenantId.toString(), accountId: record.accountId.toString(),
    contactId: record.contactId.toString(), contactName: contact?.displayName || contact?.pushName || contact?.phoneE164 || contact?.waId || 'جهة اتصال',
    contactPhone: contact?.phoneE164, ownerUserId: record.ownerUserId.toString(), ownerName: record.ownerName,
    createdByUserId: record.createdByUserId.toString(), dueAt: record.dueAt.toISOString(), note: record.note,
    status: record.status, outcome: record.outcome, closedAt: dateString(record.closedAt),
    closedByUserId: record.closedByUserId?.toString(),
    closedByName: record.closedByUserId ? names?.get(record.closedByUserId.toString()) : undefined, createdAt: record.createdAt.toISOString(), updatedAt: record.updatedAt.toISOString(),
    changes: (record.changes ?? []).map(change => ({ action: change.action, actorUserId: change.actorUserId.toString(),
      actorName: names?.get(change.actorUserId.toString()), at: change.at.toISOString(), before: change.before, after: change.after })),
    reminderNotifiedAt: dateString(record.reminderNotification?.notifiedAt),
    reminderReadAt: dateString(record.reminderNotification?.readAt)
  };
}

@Injectable()
export class FollowUpsService {
  constructor(
    @InjectModel('FollowUp') private readonly followUps: Model<FollowUpRecord>,
    @InjectModel('FollowUpDailySummary') private readonly summaries: Model<FollowUpDailySummaryRecord>,
    @InjectModel('Contact') private readonly contacts: Model<ContactRecord>,
    @InjectModel('Conversation') private readonly conversations: Model<ConversationRecord>,
    @InjectModel('AccountMember') private readonly members: Model<AccountMemberRecord>,
    @InjectModel('User') private readonly users: Model<UserRecord>,
    @InjectModel('Role') private readonly roles: Model<RoleRecord>,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService
  ) {}

  private requireFeature(principal: FollowUpPrincipal): void {
    const flags = this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {};
    if (!isFeatureEnabled(flags, 'follow-ups', { tenantId: principal.tenantId, userId: principal.id })) {
      throw new NotFoundException('ميزة المتابعات غير مفعلة لهذا المستخدم');
    }
  }

  private async view(record: FollowUpDocument): Promise<FollowUpView> {
    const [contact, names] = await Promise.all([
      this.contacts.findOne({ _id: record.contactId }).lean(), this.actorNames([record])
    ]);
    return toView(record, contact ?? undefined, names);
  }

  private async actorNames(records: FollowUpDocument[]): Promise<Map<string, string>> {
    const ids = new Set(records.flatMap(record => [...(record.changes ?? []).map(change => change.actorUserId.toString()),
      ...(record.closedByUserId ? [record.closedByUserId.toString()] : [])]));
    if (!ids.size) return new Map();
    const users = await this.users.find({ _id: { $in: [...ids].map(id => new Types.ObjectId(id)) } }).select('_id name').lean();
    return new Map(users.map(user => [user._id.toString(), user.name]));
  }

  private async canUseConversation(principal: FollowUpPrincipal, accountId: string, contactId: string): Promise<boolean> {
    return Boolean(await this.conversations.exists({ $and: [
      { accountId, contactId }, accessibleBy(principal.ability, 'read').ofType('Conversation')
    ] }));
  }

  private async owner(principal: FollowUpPrincipal, accountId: string, ownerUserId: string) {
    const user = await this.users.findOne({ _id: ownerUserId }).lean();
    if (!user || user.status !== 'active') throw new BadRequestException('Follow-up owner is not active');
    const role = await this.roles.findById(user.roleId).lean();
    if (!role) throw new BadRequestException('Follow-up owner role is missing');
    const permissions = role.permissions.filter(isPermission);
    if (!permissions.includes('followups:read') && !permissions.includes('followups:read_all')) {
      throw new ForbiddenException('Follow-up owner lacks follow-up access');
    }
    const membershipRecords = await this.members.find({ userId: user._id }).lean();
    const ability = defineAbilityFor({ id: user._id.toString(), tenantId: principal.tenantId }, { permissions },
      membershipRecords.map(member => ({ accountId: member.accountId.toString(), level: member.level })));
    if (!ability.can('read', subject('WhatsAppAccount', { tenantId: principal.tenantId, _id: accountId }))) {
      throw new ForbiddenException('Follow-up owner must have access to the selected WhatsApp number');
    }
    return { id: user._id, name: user.name };
  }

  async list(principal: FollowUpPrincipal, rawQuery: unknown): Promise<FollowUpView[]> {
    this.requireFeature(principal);
    const query = followUpListQuerySchema.parse(rawQuery);
    const now = new Date();
    const day = localDay(now);
    const completed = query.bucket === 'completed';
    const dueFilter = completed ? {} : query.bucket === 'today'
      ? { dueAt: { $gte: now, $lt: day.end } }
      : query.bucket === 'overdue' ? { dueAt: { $lt: now } } : { dueAt: { $gte: day.end } };
    const filter = { ...dueFilter, status: completed ? 'completed' as const : 'open' as const, ...(query.accountId ? { accountId: new Types.ObjectId(query.accountId) } : {}) };
    const records = await this.followUps.find({ $and: [accessibleBy(principal.ability, 'read').ofType('FollowUp'), filter] })
      .sort(completed ? { closedAt: -1, _id: -1 } : { dueAt: 1, _id: 1 }).limit(200).lean();
    if (!records.length) return [];
    const contacts = await this.contacts.find({ _id: { $in: [...new Set(records.map(record => record.contactId.toString()))]
      .map(id => new Types.ObjectId(id)) } }).lean();
    const contactMap = new Map(contacts.map(contact => [contact._id.toString(), contact]));
    const names = await this.actorNames(records as FollowUpDocument[]);
    return records.map(record => toView(record as FollowUpDocument, contactMap.get(record.contactId.toString()), names));
  }

  /** `own` feeds the personal daily reminder; `visible` counts everything the matching list shows. */
  async summary(principal: FollowUpPrincipal, scope: 'own' | 'visible' = 'own'): Promise<FollowUpDailySummaryView> {
    this.requireFeature(principal);
    const now = new Date();
    const day = localDay(now);
    const readable = accessibleBy(principal.ability, 'read').ofType('FollowUp');
    const open = { status: 'open' as const, ...(scope === 'own' ? { ownerUserId: new Types.ObjectId(principal.id) } : {}) };
    const [todayCount, overdueCount, stored] = await Promise.all([
      this.followUps.countDocuments({ $and: [readable, open, { dueAt: { $gte: now, $lt: day.end } }] }),
      this.followUps.countDocuments({ $and: [readable, open, { dueAt: { $lt: now } }] }),
      this.summaries.findOne({ tenantId: principal.tenantId, ownerUserId: new Types.ObjectId(principal.id), localDate: day.key }).lean()
    ]);
    return { date: day.key, todayCount, overdueCount, createdAt: stored?.createdAt.toISOString() };
  }

  async notifications(principal: FollowUpPrincipal): Promise<FollowUpNotificationView[]> {
    this.requireFeature(principal);
    const [records, dailySummary, counts] = await Promise.all([
      this.followUps.find({ $and: [accessibleBy(principal.ability, 'read').ofType('FollowUp'),
        { ownerUserId: new Types.ObjectId(principal.id), 'reminderNotification.notifiedAt': { $exists: true } }
      ] }).sort({ 'reminderNotification.notifiedAt': -1 }).limit(50).lean(),
      this.summaries.findOne({ tenantId: principal.tenantId, ownerUserId: new Types.ObjectId(principal.id), localDate: localDay(new Date()).key }).lean(),
      this.summary(principal)
    ]);
    const reminders: FollowUpNotificationView[] = records.map(record => ({ _id: record._id.toString(), kind: 'overdue', title: 'متابعة متأخرة',
      body: record.note, followUpId: record._id.toString(), accountId: record.accountId.toString(),
      createdAt: record.reminderNotification!.notifiedAt.toISOString(), readAt: dateString(record.reminderNotification?.readAt) }));
    if (dailySummary) reminders.push({ _id: dailySummary._id.toString(), kind: 'daily_summary', title: 'ملخص المتابعات اليوم',
      body: `لديك ${counts.todayCount} متابعة اليوم و${counts.overdueCount} متأخرة.`, createdAt: dailySummary.createdAt.toISOString(),
      readAt: dateString(dailySummary.readAt) });
    return reminders.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
  }

  async markReminderRead(principal: FollowUpPrincipal, id: string): Promise<{ ok: true }> {
    this.requireFeature(principal);
    const result = await this.followUps.updateOne({ $and: [
      { _id: id, ownerUserId: new Types.ObjectId(principal.id), 'reminderNotification.notifiedAt': { $exists: true } },
      accessibleBy(principal.ability, 'read').ofType('FollowUp')
    ] }, { $set: { 'reminderNotification.readAt': new Date() } });
    if (!result.matchedCount) {
      const summary = await this.summaries.updateOne({ _id: id, tenantId: principal.tenantId,
        ownerUserId: new Types.ObjectId(principal.id) }, { $set: { readAt: new Date() } });
      if (!summary.matchedCount) throw new NotFoundException('Reminder not found');
    }
    return { ok: true };
  }

  async create(principal: FollowUpPrincipal, rawInput: unknown): Promise<FollowUpView> {
    this.requireFeature(principal);
    const input = followUpCreateSchema.parse(rawInput);
    if (!await this.canUseConversation(principal, input.accountId, input.contactId)) throw new NotFoundException('Contact not found');
    const ownerId = input.ownerUserId ?? principal.id;
    const owner = await this.owner(principal, input.accountId, ownerId);
    if (ownerId !== principal.id && !principal.ability.can('assign', subject('FollowUp', {
      tenantId: principal.tenantId, accountId: input.accountId, ownerUserId: ownerId
    }))) throw new ForbiddenException('Cannot assign follow-ups to another employee');
    if (!principal.ability.can('create', subject('FollowUp', {
      tenantId: principal.tenantId, accountId: input.accountId, ownerUserId: ownerId
    }))) throw new ForbiddenException('Cannot create a follow-up for this owner');
    const dueAt = new Date(input.dueAt);
    if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('Invalid due date');
    const now = new Date();
    const record = await this.followUps.create({
      tenantId: principal.tenantId, accountId: new Types.ObjectId(input.accountId), contactId: new Types.ObjectId(input.contactId),
      ownerUserId: owner.id, ownerName: owner.name, createdByUserId: new Types.ObjectId(principal.id), dueAt,
      note: input.note, status: 'open', changes: [{ action: 'created', actorUserId: new Types.ObjectId(principal.id), at: now,
        after: { ownerUserId: owner.id.toString(), dueAt: dueAt.toISOString() } }]
    });
    await this.audit.record(principal.id, 'followup.create', 'FollowUp', record._id.toString(), {
      accountId: input.accountId, contactId: input.contactId, ownerUserId: owner.id.toString(), dueAt: dueAt.toISOString()
    });
    return this.view(record as FollowUpDocument);
  }

  async update(principal: FollowUpPrincipal, id: string, rawInput: unknown): Promise<FollowUpView> {
    this.requireFeature(principal);
    const input = followUpUpdateSchema.parse(rawInput);
    const record = await this.followUps.findOne({ $and: [
      { _id: id }, accessibleBy(principal.ability, 'update').ofType('FollowUp')
    ] });
    if (!record) throw new NotFoundException('Follow-up not found');
    const now = new Date();
    const changes: FollowUpChangeRecord[] = [];
    if (input.dueAt) {
      const dueAt = new Date(input.dueAt);
      if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('Invalid due date');
      changes.push({ action: 'rescheduled', actorUserId: new Types.ObjectId(principal.id), at: now,
        before: { dueAt: record.dueAt.toISOString() }, after: { dueAt: dueAt.toISOString() } });
      record.dueAt = dueAt;
      record.reminderNotification = undefined;
    }
    if (input.note !== undefined && input.note !== record.note) {
      changes.push({ action: 'note_updated', actorUserId: new Types.ObjectId(principal.id), at: now,
        before: { note: record.note }, after: { note: input.note } });
      record.note = input.note;
    }
    if (input.ownerUserId && input.ownerUserId !== record.ownerUserId.toString()) {
      if (!principal.ability.can('assign', subject('FollowUp', {
        tenantId: principal.tenantId, accountId: record.accountId.toString(), ownerUserId: record.ownerUserId.toString()
      }))) throw new ForbiddenException('Cannot reassign this follow-up');
      const owner = await this.owner(principal, record.accountId.toString(), input.ownerUserId);
      changes.push({ action: 'reassigned', actorUserId: new Types.ObjectId(principal.id), at: now,
        before: { ownerUserId: record.ownerUserId.toString() }, after: { ownerUserId: owner.id.toString() } });
      record.ownerUserId = owner.id;
      record.ownerName = owner.name;
      record.reminderNotification = undefined;
    }
    if (!changes.length) return this.view(record as FollowUpDocument);
    record.changes.push(...changes);
    await record.save();
    await this.audit.record(principal.id, 'followup.update', 'FollowUp', id, {
      accountId: record.accountId.toString(), changes: changes.map(change => change.action)
    });
    return this.view(record as FollowUpDocument);
  }

  async close(principal: FollowUpPrincipal, id: string, rawInput: unknown): Promise<FollowUpView> {
    this.requireFeature(principal);
    const input = followUpCloseSchema.parse(rawInput);
    const record = await this.followUps.findOne({ $and: [
      { _id: id, status: 'open' }, accessibleBy(principal.ability, 'close').ofType('FollowUp')
    ] });
    if (!record) throw new NotFoundException('Open follow-up not found');
    const now = new Date();
    record.status = 'completed';
    record.outcome = input.outcome;
    record.closedAt = now;
    record.closedByUserId = new Types.ObjectId(principal.id);
    record.changes.push({ action: 'closed', actorUserId: new Types.ObjectId(principal.id), at: now,
      before: { status: 'open' }, after: { status: 'completed', outcome: input.outcome } });
    await record.save();
    await this.audit.record(principal.id, 'followup.close', 'FollowUp', id, {
      accountId: record.accountId.toString(), ownerUserId: record.ownerUserId.toString(), outcome: input.outcome
    });
    return this.view(record as FollowUpDocument);
  }
}
