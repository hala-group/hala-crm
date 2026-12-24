import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';

export interface CallRecord {
  tenantId: Types.ObjectId; accountId: Types.ObjectId; contactId: Types.ObjectId; waCallId: string;
  direction: 'in' | 'out'; isVideo: boolean; status: 'ringing' | 'missed' | 'rejected' | 'accepted' | 'ended';
  startedAt: Date; endedAt?: Date; handlingAttributions?: CallHandlingAttributionRecord[];
  createdAt: Date; updatedAt: Date;
}

export interface CallHandlingAttributionRecord {
  claimId: string;
  handlerUserId: Types.ObjectId;
  handlerName: string;
  claimedByUserId: Types.ObjectId;
  claimedByName: string;
  claimedAt: Date;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  reviewedByUserId?: Types.ObjectId;
  reviewedByName?: string;
  reviewedAt?: Date;
  reviewNote?: string;
}

export const callSchema = new Schema<CallRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true }, accountId: { type: Schema.Types.ObjectId, required: true },
  contactId: { type: Schema.Types.ObjectId, required: true }, waCallId: { type: String, required: true },
  direction: { type: String, enum: ['in', 'out'], required: true }, isVideo: { type: Boolean, required: true },
  status: { type: String, enum: ['ringing', 'missed', 'rejected', 'accepted', 'ended'], required: true },
  startedAt: { type: Date, required: true }, endedAt: Date,
  handlingAttributions: [{
    _id: false,
    claimId: { type: String, required: true },
    handlerUserId: { type: Schema.Types.ObjectId, required: true },
    handlerName: { type: String, required: true },
    claimedByUserId: { type: Schema.Types.ObjectId, required: true },
    claimedByName: { type: String, required: true },
    claimedAt: { type: Date, required: true },
    reviewStatus: { type: String, enum: ['pending', 'approved', 'rejected'], required: true },
    reviewedByUserId: Schema.Types.ObjectId,
    reviewedByName: String,
    reviewedAt: Date,
    reviewNote: { type: String, maxlength: 1000 }
  }]
}, { collection: 'calls', timestamps: true });
callSchema.index({ tenantId: 1, accountId: 1, waCallId: 1 }, { unique: true });
callSchema.index({ tenantId: 1, accountId: 1, startedAt: -1 });
callSchema.plugin(tenantPlugin);
