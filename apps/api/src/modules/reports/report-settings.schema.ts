import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';

export interface ReportSettingsRecord {
  tenantId: Types.ObjectId;
  weeklyHours: { day: number; enabled: boolean; start: string; end: string }[];
  holidays: string[];
  confirmed: boolean;
  updatedByUserId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const reportSettingsSchema = new Schema<ReportSettingsRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, unique: true, index: true },
  weeklyHours: { type: [{ day: Number, enabled: Boolean, start: String, end: String }], default: [
    { day: 0, enabled: true, start: '09:00', end: '17:00' },
    { day: 1, enabled: true, start: '09:00', end: '17:00' },
    { day: 2, enabled: true, start: '09:00', end: '17:00' },
    { day: 3, enabled: true, start: '09:00', end: '17:00' },
    { day: 4, enabled: true, start: '09:00', end: '17:00' },
    { day: 5, enabled: false, start: '09:00', end: '17:00' },
    { day: 6, enabled: false, start: '09:00', end: '17:00' }
  ] },
  holidays: { type: [String], default: [] },
  confirmed: { type: Boolean, default: false },
  updatedByUserId: Schema.Types.ObjectId
}, { collection: 'report_settings', timestamps: true });
reportSettingsSchema.plugin(tenantPlugin);
