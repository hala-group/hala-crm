import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';

export interface FollowUpChangeRecord {
  action: 'created' | 'rescheduled' | 'note_updated' | 'reassigned' | 'closed';
  actorUserId: Types.ObjectId;
  at: Date;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

export interface FollowUpRecord {
  tenantId: Types.ObjectId;
  accountId: Types.ObjectId;
  contactId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  ownerName: string;
  createdByUserId: Types.ObjectId;
  dueAt: Date;
  note: string;
  status: 'open' | 'completed';
  outcome?: 'contacted' | 'no_answer' | 'closed';
  closedAt?: Date;
  closedByUserId?: Types.ObjectId;
  reminderNotification?: { dueAt: Date; notifiedAt: Date; readAt?: Date };
  changes: FollowUpChangeRecord[];
  createdAt: Date;
  updatedAt: Date;
}

const changeSchema = new Schema<FollowUpChangeRecord>({
  action: { type: String, enum: ['created', 'rescheduled', 'note_updated', 'reassigned', 'closed'], required: true },
  actorUserId: { type: Schema.Types.ObjectId, required: true },
  at: { type: Date, required: true },
  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed
}, { _id: false });

export const followUpSchema = new Schema<FollowUpRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
  accountId: { type: Schema.Types.ObjectId, required: true },
  contactId: { type: Schema.Types.ObjectId, required: true },
  ownerUserId: { type: Schema.Types.ObjectId, required: true },
  ownerName: { type: String, required: true },
  createdByUserId: { type: Schema.Types.ObjectId, required: true },
  dueAt: { type: Date, required: true },
  note: { type: String, required: true, maxlength: 1000 },
  status: { type: String, enum: ['open', 'completed'], default: 'open', required: true },
  outcome: { type: String, enum: ['contacted', 'no_answer', 'closed'] },
  closedAt: Date,
  closedByUserId: Schema.Types.ObjectId,
  reminderNotification: {
    dueAt: Date, notifiedAt: Date, readAt: Date
  },
  changes: { type: [changeSchema], default: [] }
}, { collection: 'follow_ups', timestamps: true });

followUpSchema.index({ tenantId: 1, ownerUserId: 1, status: 1, dueAt: 1 });
followUpSchema.index({ tenantId: 1, accountId: 1, status: 1, dueAt: 1 });
followUpSchema.index({ status: 1, dueAt: 1, ownerUserId: 1, 'reminderNotification.dueAt': 1 });
followUpSchema.plugin(tenantPlugin);
