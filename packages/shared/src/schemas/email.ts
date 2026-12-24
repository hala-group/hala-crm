import { z } from 'zod';
import { objectIdSchema } from './identity.js';

export const emailAddressSchema = z.string().trim().email().max(254).transform(value => value.toLowerCase());

export const contactEmailAddressesSchema = z.object({
  emails: z.array(emailAddressSchema).max(10)
}).strict().superRefine(({ emails }, context) => {
  if (new Set(emails).size !== emails.length) {
    context.addIssue({ code: 'custom', path: ['emails'], message: 'Duplicate email address' });
  }
});

export const emailMailboxUpdateSchema = z.object({
  host: z.string().trim().min(1).max(253),
  imapPort: z.number().int().min(1).max(65535).default(993),
  smtpHost: z.string().trim().min(1).max(253),
  smtpPort: z.number().int().min(1).max(65535).default(465),
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(1024).optional(),
  fromName: z.string().trim().max(200).optional(),
  fromAddress: emailAddressSchema,
  enabled: z.boolean().default(true)
}).strict();

export const emailReplySchema = z.object({
  clientMessageId: z.string().uuid(),
  emailMessageId: objectIdSchema,
  to: emailAddressSchema,
  text: z.string().trim().min(1).max(100_000)
}).strict();

export const emailReviewLinkSchema = z.object({
  contactId: objectIdSchema
}).strict();

export const emailReviewContactsQuerySchema = z.object({
  q: z.string().trim().min(2).max(80)
}).strict();

export const emailMessageParamsSchema = z.object({ conversationId: objectIdSchema, emailId: objectIdSchema }).strict();
export const emailAttachmentParamsSchema = emailMessageParamsSchema.extend({ attachmentId: objectIdSchema }).strict();

export type EmailMailboxUpdateInput = z.infer<typeof emailMailboxUpdateSchema>;
export type EmailReplyInput = z.infer<typeof emailReplySchema>;

export interface EmailMailboxView {
  configured: boolean;
  enabled: boolean;
  host?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  username?: string;
  fromName?: string;
  fromAddress?: string;
  syncStatus: 'not_configured' | 'waiting' | 'connected' | 'warning';
  lastSyncAt?: string;
  lastError?: string;
  syncIntervalSeconds: number;
}

export interface EmailAttachmentView {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
}

export interface EmailMessageView {
  _id: string;
  direction: 'in' | 'out';
  fromEmail: string;
  fromName?: string;
  toEmails: string[];
  subject: string;
  text: string;
  timestamp: string;
  isRead?: boolean;
  mailboxFolder?: string;
  status: 'received' | 'queued' | 'sending' | 'sent' | 'delivery_unknown' | 'failed';
  attachments: EmailAttachmentView[];
  canReply: boolean;
}

export interface EmailReviewView {
  _id: string;
  fromEmail: string;
  fromName?: string;
  subject: string;
  text: string;
  timestamp: string;
  matchStatus: 'unmatched' | 'ambiguous';
  exactCandidates: { contactId: string; name: string }[];
  domainSuggestions: { contactId: string; name: string; email: string }[];
}
