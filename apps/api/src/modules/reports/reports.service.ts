import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { accessibleBy } from '@casl/mongoose';
import { type Model, Types } from 'mongoose';
import { isFeatureEnabled, reportQuerySchema, reportSettingsUpdateSchema, type FeatureFlags,
  type ReportAccountMetrics, type ReportMetricsView, type ReportSettingsView, type ReportUserOption } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { AuditService } from '../audit/audit.service.js';
import { type CallRecord } from '../calls/call.schema.js';
import { type FollowUpChangeRecord, type FollowUpRecord } from '../follow-ups/follow-up.schema.js';
import { type MessageRecord } from '../inbox/inbox.schema.js';
import { type AccountMemberRecord, type WhatsAppAccountRecord } from '../whatsapp-accounts/account.schema.js';
import { type UserRecord } from '../users/user.schema.js';
import { type ReportSettingsRecord } from './report-settings.schema.js';

const TZ = 'Africa/Cairo' as const;
const SUCCESS = ['sent', 'delivered', 'read'] as const;
const MAX_MESSAGES = 100_000;
const MAX_FOLLOWUPS = 10_000;
type WorkInterval = { start: number; end: number };
type ReportsPrincipal = Pick<Principal, 'id' | 'tenantId' | 'ability'>;
type AccountDoc = WhatsAppAccountRecord & { _id: Types.ObjectId };
type MessageDoc = MessageRecord & { _id: Types.ObjectId };
type FollowUpDoc = FollowUpRecord & { _id: Types.ObjectId };
type SettingsInput = ReturnType<typeof reportSettingsUpdateSchema.parse>;
type AccountWork = ReportAccountMetrics & { replyMinutes: number[] };

function isSuccessful(status: MessageRecord['status']): boolean { return status === 'sent' || status === 'delivered' || status === 'read'; }

const DEFAULT_HOURS = [
  { day: 0, enabled: true, start: '09:00', end: '17:00' },
  { day: 1, enabled: true, start: '09:00', end: '17:00' },
  { day: 2, enabled: true, start: '09:00', end: '17:00' },
  { day: 3, enabled: true, start: '09:00', end: '17:00' },
  { day: 4, enabled: true, start: '09:00', end: '17:00' },
  { day: 5, enabled: false, start: '09:00', end: '17:00' },
  { day: 6, enabled: false, start: '09:00', end: '17:00' }
];

function localParts(date: Date): Record<string, number> {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date)
    .filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

function cairoLocalInstant(date: string, time: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let guess = target;
  for (let i = 0; i < 5; i++) {
    const p = localParts(new Date(guess));
    guess += target - Date.UTC(p['year']!, p['month']! - 1, p['day']!, p['hour']!, p['minute']!, p['second']!);
  }
  return new Date(guess);
}

function cairoDateLabel(instant: Date): string {
  const p = localParts(instant);
  return `${p['year']}-${String(p['month']).padStart(2, '0')}-${String(p['day']).padStart(2, '0')}`;
}

function buildWorkIntervals(start: Date, end: Date, settings: ReportSettingsView): WorkInterval[] {
  if (end <= start) return [];
  const holidays = new Set(settings.holidays);
  const fromParts = localParts(start); const toParts = localParts(end);
  const first = Date.UTC(fromParts['year']!, fromParts['month']! - 1, fromParts['day']!);
  const last = Date.UTC(toParts['year']!, toParts['month']! - 1, toParts['day']!);
  const intervals: WorkInterval[] = [];
  for (let day = first; day <= last; day += 86_400_000) {
    const date = new Date(day); const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    if (holidays.has(key)) continue;
    const dayOfWeek = date.getUTCDay(); const hours = settings.weeklyHours.find(item => item.day === dayOfWeek);
    if (!hours?.enabled) continue;
    const intervalStart = cairoLocalInstant(key, hours.start); const intervalEnd = cairoLocalInstant(key, hours.end);
    const clippedStart = Math.max(start.getTime(), intervalStart.getTime());
    const clippedEnd = Math.min(end.getTime(), intervalEnd.getTime());
    if (clippedEnd > clippedStart) intervals.push({ start: clippedStart, end: clippedEnd });
  }
  return intervals;
}

function workMinutes(start: Date, end: Date, intervals: readonly WorkInterval[]): number {
  if (end <= start) return 0;
  const from = start.getTime(); const to = end.getTime();
  let low = 0; let high = intervals.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (intervals[middle]!.end <= from) low = middle + 1;
    else high = middle;
  }
  let totalMs = 0;
  for (let index = low; index < intervals.length && intervals[index]!.start < to; index++) {
    const interval = intervals[index]!;
    totalMs += Math.max(0, Math.min(to, interval.end) - Math.max(from, interval.start));
  }
  return Math.round(totalMs / 60_000 * 100) / 100;
}

function asSettings(record?: ReportSettingsRecord | null): ReportSettingsView {
  return { timeZone: TZ, confirmed: record?.confirmed ?? false,
    weeklyHours: record?.weeklyHours ?? DEFAULT_HOURS, holidays: record?.holidays ?? [],
    updatedAt: record?.updatedAt?.toISOString() };
}

function plainChange(change: FollowUpChangeRecord): { action: string; at: Date; after?: Record<string, unknown> } {
  return { action: change.action, at: new Date(change.at), after: change.after };
}

function snapshotFollowUp(record: FollowUpDoc, end: Date): { ownerId?: string; dueAt?: Date; open?: boolean } {
  const changes = (record.changes ?? []).filter(change => new Date(change.at) < end).map(plainChange).sort((a, b) => a.at.getTime() - b.at.getTime());
  if (!changes.length) {
    if (record.createdAt >= end) return {};
    return { ownerId: record.ownerUserId.toString(), dueAt: record.dueAt,
      open: record.closedAt ? record.closedAt >= end : record.status === 'open' };
  }
  let ownerId: string | undefined; let dueAt: Date | undefined; let open = false;
  for (const change of changes) {
    const after = change.after ?? {};
    if (change.action === 'created') {
      if (typeof after['ownerUserId'] === 'string') ownerId = after['ownerUserId'];
      if (typeof after['dueAt'] === 'string') dueAt = new Date(after['dueAt']);
      open = true;
    } else if (change.action === 'rescheduled' && typeof after['dueAt'] === 'string') dueAt = new Date(after['dueAt']);
    else if (change.action === 'reassigned' && typeof after['ownerUserId'] === 'string') ownerId = after['ownerUserId'];
    else if (change.action === 'closed') open = false;
  }
  return { ownerId, dueAt, open };
}

function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  const firstMeaningful = text.trimStart().charAt(0);
  if (['=', '+', '-', '@'].includes(firstMeaningful) || (text.length > 0 && text.charCodeAt(0) < 32)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel('ReportSettings') private readonly settingsModel: Model<ReportSettingsRecord>,
    @InjectModel('WhatsAppAccount') private readonly accounts: Model<WhatsAppAccountRecord>,
    @InjectModel('AccountMember') private readonly members: Model<AccountMemberRecord>,
    @InjectModel('User') private readonly users: Model<UserRecord>,
    @InjectModel('Message') private readonly messages: Model<MessageRecord>,
    @InjectModel('Call') private readonly calls: Model<CallRecord>,
    @InjectModel('FollowUp') private readonly followUps: Model<FollowUpRecord>,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService
  ) {}

  private enabled(principal: ReportsPrincipal): boolean {
    const flags = this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {};
    return isFeatureEnabled(flags, 'reports', { tenantId: principal.tenantId, userId: principal.id });
  }

  capabilities(principal: ReportsPrincipal): { enabled: boolean } { return { enabled: this.enabled(principal) }; }
  private requireEnabled(principal: ReportsPrincipal): void {
    if (!this.enabled(principal)) throw new NotFoundException('ميزة التقارير غير مفعلة لهذا المستخدم');
  }

  async accountsFor(principal: ReportsPrincipal): Promise<{ _id: string; label: string; phoneNumber?: string }[]> {
    this.requireEnabled(principal);
    const records = await this.accounts.find({ $and: [accessibleBy(principal.ability, 'read').ofType('ReportAccount')] })
      .select('_id label phoneNumber').sort({ label: 1, _id: 1 }).lean();
    return records.map(account => ({ _id: account._id.toString(), label: account.label, phoneNumber: account.phoneNumber }));
  }

  async usersFor(principal: ReportsPrincipal, accountId?: string): Promise<ReportUserOption[]> {
    this.requireEnabled(principal);
    const accounts = await this.accounts.find({ $and: [accountId ? { _id: new Types.ObjectId(accountId) } : {},
      accessibleBy(principal.ability, 'read').ofType('ReportAccount')] }).select('_id').lean();
    if (!accounts.length) {
      if (accountId) throw new NotFoundException('رقم واتساب غير متاح للتقارير');
      return [];
    }
    const members = await this.members.find({ accountId: { $in: accounts.map(account => account._id) } }).select('userId').lean();
    if (!members.length) return [];
    const users = await this.users.find({ $and: [accessibleBy(principal.ability, 'read').ofType('ReportUser'),
      { _id: { $in: members.map(member => member.userId) }, status: 'active' }] }).select('_id name').sort({ name: 1 }).lean();
    return users.map(user => ({ _id: user._id.toString(), name: user.name }));
  }

  async getSettings(principal: ReportsPrincipal): Promise<ReportSettingsView> {
    this.requireEnabled(principal);
    return asSettings(await this.settingsModel.findOne({ tenantId: new Types.ObjectId(principal.tenantId) }).lean());
  }

  async updateSettings(principal: ReportsPrincipal, raw: unknown): Promise<ReportSettingsView> {
    this.requireEnabled(principal);
    const input = reportSettingsUpdateSchema.parse(raw) as SettingsInput;
    // tenantPlugin supplies the unique tenantId equality for the upsert.
    const record = await this.settingsModel.findOneAndUpdate({}, {
      $set: { weeklyHours: input.weeklyHours, holidays: input.holidays, confirmed: true,
        updatedByUserId: new Types.ObjectId(principal.id) }
    }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    await this.audit.record(principal.id, 'report.settings.update', 'ReportSettings', principal.tenantId, {
      timeZone: TZ, weeklyHours: input.weeklyHours, holidayCount: input.holidays.length, confirmed: true
    });
    return asSettings(record);
  }

  async generate(principal: ReportsPrincipal, raw: unknown): Promise<ReportMetricsView> {
    this.requireEnabled(principal);
    const input = reportQuerySchema.parse(raw);
    const from = new Date(input.from); const to = new Date(input.to);
    let userName: string | undefined;
    if (input.userId) {
      userName = (await this.usersFor(principal, input.accountId)).find(user => user._id === input.userId)?.name;
      if (!userName) throw new BadRequestException('الموظف غير نشط أو لا يملك وصولًا إلى الأرقام المحددة');
    }
    const accountsFilter = input.accountId ? { _id: new Types.ObjectId(input.accountId) } : {};
    const accountDocs = await this.accounts.find({ $and: [accessibleBy(principal.ability, 'read').ofType('ReportAccount'), accountsFilter] })
      .select('_id label phoneNumber').sort({ label: 1, _id: 1 }).lean() as AccountDoc[];
    if (input.accountId && !accountDocs.length) throw new NotFoundException('رقم واتساب غير متاح للتقارير');
    const accountIds = accountDocs.map(account => account._id);
    const settingsRecord = await this.settingsModel.findOne({ tenantId: new Types.ObjectId(principal.tenantId) }).lean();
    const settings = asSettings(settingsRecord);
    const workIntervals = buildWorkIntervals(from, to, settings);
    const blank = new Map<string, AccountWork>(accountDocs.map(account => [account._id.toString(), {
      accountId: account._id.toString(), accountLabel: account.label, phoneNumber: account.phoneNumber,
      conversations: 0, inboundMessages: 0, outboundMessages: 0, answeredCycles: 0, unansweredCycles: 0,
      averageFirstReplyMinutes: null, lateReplies: 0, overdueFollowUps: 0, missedCalls: 0, replyMinutes: []
    }]));
    if (!accountIds.length) return this.view(input.from, input.to, input.userId, userName, settings, []);

    const reportScope = accessibleBy(principal.ability, 'read').ofType('Report');
    const successfulMessages = { $or: [{ direction: 'in' }, { direction: 'out', status: { $in: [...SUCCESS] } }] };
    // CASL contributes Mongo operators whose inferred shape is wider than Mongoose's strict message filter type.
    const messageRows = await this.messages.find({ $and: [reportScope, { accountId: { $in: accountIds }, timestamp: { $gte: from, $lt: to } }, successfulMessages] } as never)
      .select('_id accountId conversationId direction status sentByUserId timestamp').sort({ conversationId: 1, timestamp: 1, _id: 1 })
      .limit(MAX_MESSAGES + 1).lean() as MessageDoc[];
    if (messageRows.length > MAX_MESSAGES) throw new BadRequestException('حجم بيانات الفترة كبير؛ اختر فترة أقصر أو رقم واتساب واحدًا');

    const candidateConversationIds = [...new Set(messageRows.map(message => message.conversationId.toString()))]
      .map(id => new Types.ObjectId(id));
    const priorByConversation = new Map<string, { direction: string; timestamp: Date }>();
    if (candidateConversationIds.length) {
      const prior = await this.messages.find({ $and: [reportScope,
        { accountId: { $in: accountIds }, conversationId: { $in: candidateConversationIds }, timestamp: { $lt: from } },
        { $or: [{ direction: 'in' }, { direction: 'out', status: { $in: [...SUCCESS] }, sentByUserId: { $exists: true } }] }
      ] } as never).select('conversationId direction timestamp').sort({ conversationId: 1, timestamp: -1, _id: -1 })
        .limit(MAX_MESSAGES + 1).lean() as MessageDoc[];
      if (prior.length > MAX_MESSAGES) throw new BadRequestException('السجل السابق للمحادثات كبير؛ اختر فترة أقصر أو رقم واتساب واحدًا');
      for (const row of prior) if (!priorByConversation.has(row.conversationId.toString())) {
        priorByConversation.set(row.conversationId.toString(), { direction: row.direction, timestamp: row.timestamp });
      }
    }

    const byConversation = new Map<string, MessageDoc[]>();
    for (const message of messageRows) {
      const id = message.conversationId.toString(); const list = byConversation.get(id) ?? [];
      list.push(message); byConversation.set(id, list);
    }
    const employeeConversations = new Set<string>();
    if (input.userId) for (const message of messageRows) {
      if (message.direction === 'out' && isSuccessful(message.status) && message.sentByUserId?.toString() === input.userId) {
        employeeConversations.add(message.conversationId.toString());
      }
    }
    for (const [conversationId, rows] of byConversation) {
      const prior = priorByConversation.get(conversationId);
      let waiting: Date | undefined = prior?.direction === 'in' ? new Date(from.getTime() - 1) : undefined;
      for (const row of rows) {
        if (row.direction === 'in') {
          if (!waiting) waiting = row.timestamp;
        } else if (isSuccessful(row.status) && row.sentByUserId && waiting) {
          const cycleStart = waiting;
          waiting = undefined;
          if (cycleStart >= from && cycleStart < to && (!input.userId || row.sentByUserId.toString() === input.userId)) {
            const account = blank.get(row.accountId.toString()); if (!account) continue;
            const minutes = workMinutes(cycleStart, row.timestamp, workIntervals);
            account.answeredCycles++; account.replyMinutes.push(minutes);
            if (minutes > 30) account.lateReplies++;
          }
        }
      }
      if (waiting && waiting >= from && waiting < to) {
        const accountId = rows[0]?.accountId.toString(); const account = accountId ? blank.get(accountId) : undefined;
        if (account) account.unansweredCycles++;
      }
    }

    const reportConversationIds = input.userId ? employeeConversations : new Set(byConversation.keys());
    for (const message of messageRows) {
      const account = blank.get(message.accountId.toString()); if (!account) continue;
      if (!reportConversationIds.has(message.conversationId.toString())) continue;
      if (message.direction === 'in') account.inboundMessages++;
      else if (isSuccessful(message.status) && (!input.userId || message.sentByUserId?.toString() === input.userId)) account.outboundMessages++;
    }
    const conversationsByAccount = new Map<string, Set<string>>();
    for (const conversationId of reportConversationIds) {
      const messages = byConversation.get(conversationId); const accountId = messages?.[0]?.accountId.toString();
      if (!accountId) continue;
      const set = conversationsByAccount.get(accountId) ?? new Set<string>(); set.add(conversationId); conversationsByAccount.set(accountId, set);
    }
    for (const [accountId, ids] of conversationsByAccount) { const account = blank.get(accountId); if (account) account.conversations = ids.size; }

    const missedRows = await this.calls.find({ $and: [reportScope,
      { accountId: { $in: accountIds }, direction: 'in', status: 'missed', startedAt: { $gte: from, $lt: to } }
    ] }).select('accountId').limit(MAX_MESSAGES + 1).lean();
    if (missedRows.length > MAX_MESSAGES) throw new BadRequestException('عدد المكالمات كبير؛ اختر فترة أقصر أو رقم واتساب واحدًا');
    for (const call of missedRows) {
      const account = blank.get(call.accountId.toString()); if (account) account.missedCalls++;
    }

    const followUpRows = await this.followUps.find({ $and: [reportScope, { accountId: { $in: accountIds }, createdAt: { $lt: to } }] })
      .select('accountId ownerUserId ownerName dueAt status closedAt createdAt changes').limit(MAX_FOLLOWUPS + 1).lean() as FollowUpDoc[];
    if (followUpRows.length > MAX_FOLLOWUPS) throw new BadRequestException('عدد المتابعات كبير؛ اختر رقم واتساب واحدًا لتقليل نطاق التقرير');
    // A period that ends in the future is measured now, so follow-ups that are not due yet never count as overdue.
    const measuredAt = new Date(Math.min(to.getTime(), Date.now()));
    for (const followUp of followUpRows) {
      const state = snapshotFollowUp(followUp, measuredAt);
      if (!state.open || !state.ownerId || !state.dueAt || state.dueAt >= measuredAt || (input.userId && state.ownerId !== input.userId)) continue;
      const account = blank.get(followUp.accountId.toString()); if (account) account.overdueFollowUps++;
    }

    const rows = [...blank.values()];
    for (const row of rows) row.averageFirstReplyMinutes = row.replyMinutes.length
      ? Math.round(row.replyMinutes.reduce((sum, value) => sum + value, 0) / row.replyMinutes.length * 100) / 100 : null;
    return this.view(input.from, input.to, input.userId, userName, settings, rows);
  }

  private view(from: string, to: string, userId: string | undefined, userName: string | undefined,
    settings: ReportSettingsView, rows: AccountWork[]): ReportMetricsView {
    const totals = rows.reduce((sum, row) => {
      sum.conversations += row.conversations; sum.inboundMessages += row.inboundMessages; sum.outboundMessages += row.outboundMessages;
      sum.answeredCycles += row.answeredCycles; sum.unansweredCycles += row.unansweredCycles; sum.lateReplies += row.lateReplies;
      sum.overdueFollowUps += row.overdueFollowUps; sum.missedCalls += row.missedCalls; sum.replyMinutes.push(...row.replyMinutes);
      return sum;
    }, { conversations: 0, inboundMessages: 0, outboundMessages: 0, answeredCycles: 0, unansweredCycles: 0,
      lateReplies: 0, overdueFollowUps: 0, missedCalls: 0, replyMinutes: [] as number[] });
    const average = totals.replyMinutes.length
      ? Math.round(totals.replyMinutes.reduce((sum, value) => sum + value, 0) / totals.replyMinutes.length * 100) / 100 : null;
    const { replyMinutes: _replyMinutes, ...summary } = totals;
    return { from, to, userId, userName, timeZone: TZ, lateThresholdMinutes: 30, settingsConfirmed: settings.confirmed,
      settings, accounts: rows.map(({ replyMinutes: _minutes, ...row }) => row),
      totals: { ...summary, averageFirstReplyMinutes: average } };
  }

  async exportCsv(principal: ReportsPrincipal, raw: unknown): Promise<{ csv: string; report: ReportMetricsView }> {
    const report = await this.generate(principal, raw);
    const localFrom = cairoDateLabel(new Date(report.from));
    const localToInclusive = cairoDateLabel(new Date(Date.parse(report.to) - 1));
    const header = ['من (القاهرة)', 'إلى (القاهرة، شامل)', 'الموظف', 'رقم واتساب', 'رقم الهاتف', 'المحادثات', 'الرسائل الواردة', 'الرسائل الصادرة الناجحة', 'دورات الرد المجابة',
      'دورات الانتظار غير المجابة', 'متوسط أول رد (دقيقة عمل)', 'الردود المتأخرة', 'المتابعات المتأخرة عند نهاية الفترة', 'المكالمات الفائتة'];
    const data = report.accounts.map(row => [localFrom, localToInclusive, report.userName ?? '', row.accountLabel, row.phoneNumber ?? '',
      row.conversations, row.inboundMessages, row.outboundMessages,
      row.answeredCycles, row.unansweredCycles, row.averageFirstReplyMinutes, row.lateReplies, row.overdueFollowUps, row.missedCalls]);
    const totals = report.totals;
    data.push([localFrom, localToInclusive, report.userName ?? '', 'الإجمالي', '', totals.conversations, totals.inboundMessages, totals.outboundMessages, totals.answeredCycles,
      totals.unansweredCycles, totals.averageFirstReplyMinutes, totals.lateReplies, totals.overdueFollowUps, totals.missedCalls]);
    const csv = '\uFEFF' + [header, ...data].map(row => row.map(value => csvCell(value as string | number | null | undefined)).join(',')).join('\r\n');
    await this.audit.record(principal.id, 'report.export', 'Report', report.accounts.map(row => row.accountId).join(','), {
      accountIds: report.accounts.map(row => row.accountId), from: report.from, to: report.to, userId: report.userId,
      exportedRows: report.accounts.length + 1, counts: report.totals, timeZone: TZ
    });
    return { csv, report };
  }
}
