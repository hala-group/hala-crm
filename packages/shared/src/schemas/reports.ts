import { z } from 'zod';
import { objectIdSchema } from './identity.js';

const dateTimeSchema = z.string().datetime({ offset: true });
const dayHoursSchema = z.object({
  day: z.number().int().min(0).max(6),
  enabled: z.boolean(),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
}).strict().superRefine((hours, context) => {
  if (hours.enabled && hours.start >= hours.end) context.addIssue({ code: 'custom', path: ['end'], message: 'End must be after start' });
});

export const reportQuerySchema = z.object({
  from: dateTimeSchema,
  to: dateTimeSchema,
  accountId: objectIdSchema.optional(),
  userId: objectIdSchema.optional()
}).strict().superRefine((query, context) => {
  const from = Date.parse(query.from); const to = Date.parse(query.to);
  if (from >= to) context.addIssue({ code: 'custom', path: ['to'], message: 'Report end must be after start' });
  if (to - from > 90 * 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000) {
    context.addIssue({ code: 'custom', path: ['to'], message: 'Report period cannot exceed 90 days' });
  }
});

export const reportSettingsUpdateSchema = z.object({
  weeklyHours: z.array(dayHoursSchema).length(7),
  holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(1000)
}).strict().superRefine((settings, context) => {
  const days = settings.weeklyHours.map(day => day.day);
  if (new Set(days).size !== 7 || [...days].sort((a, b) => a - b).some((day, index) => day !== index)) {
    context.addIssue({ code: 'custom', path: ['weeklyHours'], message: 'Weekly schedule must include each day once' });
  }
  if (new Set(settings.holidays).size !== settings.holidays.length) {
    context.addIssue({ code: 'custom', path: ['holidays'], message: 'Holiday dates must be unique' });
  }
  for (const [index, holiday] of settings.holidays.entries()) {
    const parsed = new Date(`${holiday}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== holiday) {
      context.addIssue({ code: 'custom', path: ['holidays', index], message: 'Holiday must be a real calendar date' });
    }
  }
});

export const reportAccountQuerySchema = z.object({ accountId: objectIdSchema.optional() }).strict();

export interface ReportWeeklyHours { day: number; enabled: boolean; start: string; end: string }
export interface ReportSettingsView {
  timeZone: 'Africa/Cairo';
  confirmed: boolean;
  weeklyHours: ReportWeeklyHours[];
  holidays: string[];
  updatedAt?: string;
}
export interface ReportAccountOption { _id: string; label: string; phoneNumber?: string }
export interface ReportUserOption { _id: string; name: string }
export interface ReportAccountMetrics {
  accountId: string;
  accountLabel: string;
  phoneNumber?: string;
  conversations: number;
  inboundMessages: number;
  outboundMessages: number;
  answeredCycles: number;
  unansweredCycles: number;
  averageFirstReplyMinutes: number | null;
  lateReplies: number;
  overdueFollowUps: number;
  missedCalls: number;
}
export interface ReportMetricsView {
  from: string;
  to: string;
  userId?: string;
  userName?: string;
  timeZone: 'Africa/Cairo';
  lateThresholdMinutes: 30;
  settingsConfirmed: boolean;
  settings: ReportSettingsView;
  accounts: ReportAccountMetrics[];
  totals: Omit<ReportAccountMetrics, 'accountId' | 'accountLabel' | 'phoneNumber'>;
}
