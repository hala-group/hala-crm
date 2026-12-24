import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';

export interface FollowUpDailySummaryRecord {
  tenantId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  localDate: string;
  todayCount: number;
  overdueCount: number;
  readAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const followUpDailySummarySchema = new Schema<FollowUpDailySummaryRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
  ownerUserId: { type: Schema.Types.ObjectId, required: true },
  localDate: { type: String, required: true },
  todayCount: { type: Number, required: true },
  overdueCount: { type: Number, required: true },
  readAt: Date
}, { collection: 'follow_up_daily_summaries', timestamps: true });

followUpDailySummarySchema.index({ tenantId: 1, ownerUserId: 1, localDate: 1 }, { unique: true });
followUpDailySummarySchema.plugin(tenantPlugin);
