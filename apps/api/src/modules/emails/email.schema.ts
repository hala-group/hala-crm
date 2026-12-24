import { Schema, Types } from 'mongoose';
import { tenantPlugin } from '../../common/tenant.plugin.js';

export interface EmailAttachmentRecord {
  _id: Types.ObjectId;
  fileName: string;
  mimeType: string;
  size: number;
  storageKey: string;
  storageDriver: 'local' | 's3' | 'hostinger';
}

export interface EmailMailboxRecord {
  tenantId: Types.ObjectId;
  host: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  username: string;
  passwordEnc: string;
  fromName?: string;
  fromAddress: string;
  enabled: boolean;
  syncStatus: 'waiting' | 'connected' | 'warning';
  lastError?: string;
  lastSyncAt?: Date;
  activatedAt?: Date;
  uidValidity?: string;
  lastUid: number;
  configFingerprint?: string;
  syncLeaseOwner?: string;
  syncLeaseUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface EmailMessageRecord {
  tenantId: Types.ObjectId;
  mailboxId: Types.ObjectId;
  uidValidity?: string;
  uid?: number;
  sourceHash?: string;
  messageId?: string;
  direction: 'in' | 'out';
  fromEmail: string;
  fromName?: string;
  toEmails: string[];
  subject: string;
  text: string;
  timestamp: Date;
  isRead?: boolean;
  mailboxFolder?: string;
  sourceStorageKey?: string;
  sourceStorageDriver?: 'local' | 's3' | 'hostinger';
  attachments: EmailAttachmentRecord[];
  contactId?: Types.ObjectId;
  conversationId?: Types.ObjectId;
  matchStatus: 'matched' | 'unmatched' | 'ambiguous' | 'manual';
  exactCandidateContactIds: Types.ObjectId[];
  status: 'received' | 'queued' | 'sending' | 'sent' | 'delivery_unknown' | 'failed';
  clientMessageId?: string;
  inReplyToEmailMessageId?: Types.ObjectId;
  inReplyToMessageId?: string;
  sentByUserId?: Types.ObjectId;
  sendingStartedAt?: Date;
  sentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const emailMailboxSchema = new Schema<EmailMailboxRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, unique: true, index: true },
  host: { type: String, required: true }, imapPort: { type: Number, required: true },
  smtpHost: { type: String, required: true }, smtpPort: { type: Number, required: true },
  username: { type: String, required: true }, passwordEnc: { type: String, required: true },
  fromName: String, fromAddress: { type: String, required: true, lowercase: true },
  enabled: { type: Boolean, default: true },
  syncStatus: { type: String, enum: ['waiting', 'connected', 'warning'], default: 'waiting' },
  lastError: String, lastSyncAt: Date, activatedAt: Date, uidValidity: String,
  lastUid: { type: Number, default: 0 }, syncLeaseOwner: String, syncLeaseUntil: Date, configFingerprint: String
}, { collection: 'email_mailboxes', timestamps: true });
emailMailboxSchema.plugin(tenantPlugin);

const attachmentSchema = new Schema<EmailAttachmentRecord>({
  fileName: { type: String, required: true }, mimeType: { type: String, required: true },
  size: { type: Number, required: true }, storageKey: { type: String, required: true },
  storageDriver: { type: String, enum: ['local', 's3', 'hostinger'], required: true }
}, { _id: true });

export const emailMessageSchema = new Schema<EmailMessageRecord>({
  tenantId: { type: Schema.Types.ObjectId, required: true, index: true },
  mailboxId: { type: Schema.Types.ObjectId, required: true }, uidValidity: String, uid: Number,
  sourceHash: String, messageId: String,
  direction: { type: String, enum: ['in', 'out'], required: true },
  fromEmail: { type: String, required: true, lowercase: true }, fromName: String,
  toEmails: { type: [String], default: [] }, subject: { type: String, default: '' },
  text: { type: String, default: '' }, timestamp: { type: Date, required: true },
  isRead: Boolean, mailboxFolder: String, sourceStorageKey: String,
  sourceStorageDriver: { type: String, enum: ['local', 's3', 'hostinger'] },
  attachments: { type: [attachmentSchema], default: [] }, contactId: Schema.Types.ObjectId,
  conversationId: Schema.Types.ObjectId,
  matchStatus: { type: String, enum: ['matched', 'unmatched', 'ambiguous', 'manual'], required: true },
  exactCandidateContactIds: { type: [Schema.Types.ObjectId], default: [] },
  status: { type: String, enum: ['received', 'queued', 'sending', 'sent', 'delivery_unknown', 'failed'], required: true },
  clientMessageId: String, inReplyToEmailMessageId: Schema.Types.ObjectId, inReplyToMessageId: String,
  sentByUserId: Schema.Types.ObjectId, sendingStartedAt: Date, sentAt: Date
}, { collection: 'email_messages', timestamps: true });
emailMessageSchema.index({ tenantId: 1, mailboxId: 1, uidValidity: 1, uid: 1 }, { unique: true,
  partialFilterExpression: { uid: { $type: 'number' } } });
emailMessageSchema.index({ tenantId: 1, mailboxId: 1, sourceHash: 1 }, { unique: true,
  partialFilterExpression: { sourceHash: { $type: 'string' } } });
emailMessageSchema.index({ tenantId: 1, clientMessageId: 1 }, { unique: true,
  partialFilterExpression: { clientMessageId: { $type: 'string' } } });
emailMessageSchema.index({ tenantId: 1, contactId: 1, timestamp: -1 });
emailMessageSchema.index({ tenantId: 1, matchStatus: 1, timestamp: -1 });
emailMessageSchema.plugin(tenantPlugin);
