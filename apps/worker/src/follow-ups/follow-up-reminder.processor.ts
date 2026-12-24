import { defineAbilityFor, isFeatureEnabled, isPermission, type FeatureFlags, subject, type AccountLevel, type Permission } from '@hala/shared';
import { type Connection, Types } from 'mongoose';
import { type DomainEvent } from '@hala/shared';

const TIME_ZONE = 'Africa/Cairo';

interface FollowUpCandidate {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  accountId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  dueAt: Date;
}
interface ReminderUser { _id: Types.ObjectId; tenantId: Types.ObjectId; roleId: Types.ObjectId; name: string; status: string }
interface ReminderRole { _id: Types.ObjectId; tenantId: Types.ObjectId; permissions: string[] }
interface ReminderMember { accountId: Types.ObjectId; level: AccountLevel }

function localDateAndHour(now: Date): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return { date: `${values['year']}-${values['month']}-${values['day']}`, hour: Number(values['hour']) };
}

export class FollowUpReminderProcessor {
  constructor(private readonly connection: Connection, private readonly publish: (event: DomainEvent) => Promise<void>,
    private readonly flags: FeatureFlags) {}

  async poll(): Promise<void> {
    if (!this.flags['follow-ups']?.enabled) return;
    const db = this.connection.db;
    if (!db) throw new Error('MONGO_NOT_READY');
    const now = new Date();
    await this.notifyDue(db, now);
    const local = localDateAndHour(now);
    if (local.hour >= 9) await this.createDailySummaries(db, now, local.date);
  }

  private async abilityFor(db: NonNullable<Connection['db']>, tenantId: Types.ObjectId, userId: Types.ObjectId) {
    if (!isFeatureEnabled(this.flags, 'follow-ups', { tenantId: tenantId.toString(), userId: userId.toString() })) return undefined;
    const users = db.collection<ReminderUser>('users');
    const user = await users.findOne({ _id: userId, tenantId, status: 'active' });
    if (!user) return undefined;
    const role = await db.collection<ReminderRole>('roles').findOne({ _id: user.roleId, tenantId });
    if (!role) return undefined;
    const permissions = role.permissions.filter(isPermission) as Permission[];
    if (!permissions.includes('followups:read') && !permissions.includes('followups:read_all')) return undefined;
    const members = await db.collection<ReminderMember & { tenantId: Types.ObjectId; userId: Types.ObjectId }>('whatsapp_account_members')
      .find({ tenantId, userId }).toArray();
    const ability = defineAbilityFor({ id: userId.toString(), tenantId: tenantId.toString() }, { permissions },
      members.map(member => ({ accountId: member.accountId.toString(), level: member.level })));
    return { user, permissions, members, ability };
  }

  private async notifyDue(db: NonNullable<Connection['db']>, now: Date): Promise<void> {
    const followUps = db.collection<FollowUpCandidate>('follow_ups');
    const eligibleRoles = await db.collection<ReminderRole>('roles').find({
      permissions: { $in: ['followups:read', 'followups:read_all'] }
    }).project({ _id: 1 }).toArray();
    const roleIds = eligibleRoles.map(role => role._id);
    const activeOwners = await db.collection<ReminderUser>('users').find({ status: 'active', roleId: { $in: roleIds } })
      .project({ _id: 1 }).toArray();
    const candidates = await followUps.find({ status: 'open', dueAt: { $lte: now }, ownerUserId: { $in: activeOwners.map(user => user._id) },
      $or: [{ 'reminderNotification.dueAt': { $exists: false } }, { $expr: { $ne: ['$reminderNotification.dueAt', '$dueAt'] } }] })
      .sort({ dueAt: 1 }).limit(500).toArray();
    for (const record of candidates) {
      const resolved = await this.abilityFor(db, record.tenantId, record.ownerUserId);
      if (!resolved?.ability.can('read', subject('FollowUp', { tenantId: record.tenantId.toString(),
        accountId: record.accountId.toString(), ownerUserId: record.ownerUserId.toString() }))) continue;
      const dueAt = record.dueAt;
      const result = await followUps.updateOne({ _id: record._id, tenantId: record.tenantId, accountId: record.accountId,
        ownerUserId: record.ownerUserId, status: 'open', dueAt: { $lte: now },
        $or: [{ 'reminderNotification.dueAt': { $exists: false } }, { 'reminderNotification.dueAt': { $ne: dueAt } }] },
      { $set: { reminderNotification: { dueAt, notifiedAt: now } } });
      if (!result.modifiedCount) continue;
      await this.publish({ type: 'followup.reminder', tenantId: record.tenantId.toString(), accountId: record.accountId.toString(),
        userId: record.ownerUserId.toString(), followUpId: record._id.toString(), dueAt: dueAt.toISOString() });
    }
  }

  private async createDailySummaries(db: NonNullable<Connection['db']>, now: Date, localDate: string): Promise<void> {
    const users = await db.collection<ReminderUser>('users').find({ status: 'active' }).toArray();
    const summaries = db.collection<{ tenantId: Types.ObjectId; ownerUserId: Types.ObjectId; localDate: string }>('follow_up_daily_summaries');
    const followUps = db.collection('follow_ups');
    const local = this.localDayBounds(now);
    const existingRows = await summaries.find({ localDate }).project({ tenantId: 1, ownerUserId: 1 }).toArray();
    const existing = new Set(existingRows.map(row => `${row.tenantId.toString()}:${row.ownerUserId.toString()}`));
    for (const user of users) {
      const summaryKey = `${user.tenantId.toString()}:${user._id.toString()}`;
      if (existing.has(summaryKey)) continue;
      const resolved = await this.abilityFor(db, user.tenantId, user._id);
      if (!resolved) continue;
      const allAccounts = resolved.permissions.includes('accounts:access_all');
      const accountIds = resolved.members.filter(member => ['view', 'reply', 'manage'].includes(member.level))
        .map(member => member.accountId);
      if (!allAccounts && accountIds.length === 0) continue;
      const scope = { tenantId: user.tenantId, ownerUserId: user._id, status: 'open',
        ...(!allAccounts ? { accountId: { $in: accountIds } } : {}) };
      const [todayCount, overdueCount] = await Promise.all([
        followUps.countDocuments({ ...scope, dueAt: { $gte: now, $lt: local.end } }),
        followUps.countDocuments({ ...scope, dueAt: { $lt: now } })
      ]);
      try {
        const inserted = await summaries.updateOne({ tenantId: user.tenantId, ownerUserId: user._id, localDate },
          { $setOnInsert: { tenantId: user.tenantId, ownerUserId: user._id, localDate, todayCount, overdueCount,
            createdAt: now, updatedAt: now } }, { upsert: true });
        if (inserted.upsertedId) await this.publish({ type: 'followup.daily_summary', tenantId: user.tenantId.toString(),
          userId: user._id.toString(), summaryId: inserted.upsertedId.toString(), localDate });
        existing.add(summaryKey);
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 11000)) throw error;
      }
    }
  }

  private localDayBounds(now: Date): { end: Date } {
    const local = localDateAndHour(now).date.split('-').map(Number);
    const midnight = (year: number, month: number, day: number): Date => {
      let guess = Date.UTC(year, month - 1, day);
      const desired = guess;
      for (let i = 0; i < 4; i++) {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
        const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
        const observed = Date.UTC(values['year']!, values['month']! - 1, values['day']!, values['hour']!, values['minute']!, values['second']!);
        guess += desired - observed;
      }
      return new Date(guess);
    };
    const [year, month, day] = local;
    const next = new Date(Date.UTC(year!, month! - 1, day! + 1));
    return { end: midnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()) };
  }
}
