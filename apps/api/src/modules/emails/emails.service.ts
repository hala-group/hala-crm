import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { accessibleBy } from '@casl/mongoose';
import { createHash } from 'node:crypto';
import { type Model, Types } from 'mongoose';
import { contactEmailAddressesSchema, emailMailboxUpdateSchema, emailReplySchema, emailReviewLinkSchema, emailReviewContactsQuerySchema,
  isFeatureEnabled, subject, type EmailMailboxView, type EmailMessageView, type EmailReviewView, type FeatureFlags } from '@hala/shared';
import { createStorageRegistry } from '@hala/shared/storage';
import { encryptSecret } from '@hala/shared/secrets';
import { type Principal } from '../../common/auth.types.js';
import { AuditService } from '../audit/audit.service.js';
import { type ContactRecord, type ConversationRecord } from '../inbox/inbox.schema.js';
import { type EmailMailboxRecord, type EmailMessageRecord } from './email.schema.js';

type EmailPrincipal = Pick<Principal, 'id' | 'tenantId' | 'ability' | 'role'>;
type EmailDoc = EmailMessageRecord & { _id: Types.ObjectId };
type ContactDoc = ContactRecord & { _id: Types.ObjectId };
type ConversationDoc = ConversationRecord & { _id: Types.ObjectId };

function contactName(contact: ContactRecord): string {
  return contact.displayName || contact.pushName || contact.phoneE164 || contact.waId || 'جهة اتصال';
}

function escapeRegex(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function asMessageView(record: EmailDoc): EmailMessageView {
  return { _id: record._id.toString(), direction: record.direction, fromEmail: record.fromEmail, fromName: record.fromName,
    toEmails: record.toEmails, subject: record.subject, text: record.text, timestamp: record.timestamp.toISOString(),
    isRead: record.isRead, mailboxFolder: record.mailboxFolder, status: record.status,
    attachments: record.attachments.map(attachment => ({ id: attachment._id.toString(), fileName: attachment.fileName,
      mimeType: attachment.mimeType, size: attachment.size })), canReply: record.direction === 'in' };
}

@Injectable()
export class EmailsService {
  private readonly storage = createStorageRegistry();

  constructor(
    @InjectModel('EmailMailbox') private readonly mailboxes: Model<EmailMailboxRecord>,
    @InjectModel('EmailMessage') private readonly emailMessages: Model<EmailMessageRecord>,
    @InjectModel('Contact') private readonly contacts: Model<ContactRecord>,
    @InjectModel('Conversation') private readonly conversations: Model<ConversationRecord>,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ConfigService) private readonly config: ConfigService
  ) {}

  private featureEnabled(principal: EmailPrincipal): boolean {
    const flags = this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {};
    return isFeatureEnabled(flags, 'email-sync', { tenantId: principal.tenantId, userId: principal.id });
  }

  capabilities(principal: EmailPrincipal): { enabled: boolean } { return { enabled: this.featureEnabled(principal) }; }

  private requireFeature(principal: EmailPrincipal): void {
    if (!this.featureEnabled(principal)) throw new NotFoundException('ميزة البريد غير مفعلة لهذا المستخدم');
  }

  private requireEmailAction(principal: EmailPrincipal, action: 'read' | 'send' | 'manage' | 'review'): void {
    const resource = action === 'manage' ? 'EmailMailbox' : 'EmailMessage';
    if (!principal.ability.can(action, subject(resource, { tenantId: principal.tenantId }))) {
      throw new ForbiddenException('Permission denied');
    }
  }

  private async authorizedConversation(principal: EmailPrincipal, id: string): Promise<ConversationDoc> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Conversation not found');
    const record = await this.conversations.findOne({ $and: [
      { _id: new Types.ObjectId(id), tenantId: principal.tenantId },
      accessibleBy(principal.ability, 'read').ofType('Conversation')
    ] }).lean() as ConversationDoc | null;
    if (!record) throw new NotFoundException('Conversation not found');
    return record;
  }

  async mailbox(principal: EmailPrincipal): Promise<EmailMailboxView> {
    const syncIntervalSeconds = this.config.get<number>('EMAIL_SYNC_INTERVAL_SECONDS') ?? 60;
    const mailbox = await this.mailboxes.findOne({ tenantId: principal.tenantId }).lean();
    if (!mailbox) return { configured: false, enabled: false, syncStatus: 'not_configured', syncIntervalSeconds };
    return { configured: true, enabled: mailbox.enabled, host: mailbox.host, imapPort: mailbox.imapPort,
      smtpHost: mailbox.smtpHost, smtpPort: mailbox.smtpPort, username: mailbox.username, fromName: mailbox.fromName,
      fromAddress: mailbox.fromAddress, syncStatus: mailbox.syncStatus,
      lastSyncAt: mailbox.lastSyncAt?.toISOString(), lastError: mailbox.lastError, syncIntervalSeconds };
  }

  async updateMailbox(principal: EmailPrincipal, raw: unknown): Promise<EmailMailboxView> {
    this.requireEmailAction(principal, 'manage');
    const input = emailMailboxUpdateSchema.parse(raw);
    const tenantId = new Types.ObjectId(principal.tenantId);
    const existing = await this.mailboxes.findOne({ tenantId }).lean();
    if (!input.password && (!existing || existing.host !== input.host || existing.imapPort !== input.imapPort ||
      existing.smtpHost !== input.smtpHost || existing.smtpPort !== input.smtpPort || existing.username !== input.username)) {
      throw new BadRequestException('أدخل كلمة المرور عند إعداد الصندوق أو تغيير الخادم أو المنفذ أو اسم المستخدم');
    }
    const encryptionKey = process.env.ENCRYPTION_KEY_BASE64 ?? '';
    let passwordEnc = existing?.passwordEnc;
    if (input.password) {
      try { passwordEnc = encryptSecret(input.password, encryptionKey); }
      catch { throw new BadRequestException('مفتاح تشفير الخادم غير مضبوط أو غير صالح'); }
    }
    if (!passwordEnc) throw new BadRequestException('بيانات اعتماد صندوق البريد غير مكتملة');
    const configFingerprint = createHash('sha256').update([input.host, input.imapPort, input.username].join('|')).digest('hex');
    const sameMailbox = existing?.configFingerprint === configFingerprint;
    const update: Record<string, unknown> = { $set: {
      host: input.host, imapPort: input.imapPort, smtpHost: input.smtpHost, smtpPort: input.smtpPort,
      username: input.username, passwordEnc, fromName: input.fromName, fromAddress: input.fromAddress,
      enabled: input.enabled, syncStatus: 'waiting',
      configFingerprint,
    } };
    if (sameMailbox) update['$unset'] = { lastError: 1, syncLeaseOwner: 1, syncLeaseUntil: 1 };
    else {
      (update['$set'] as Record<string, unknown>)['lastUid'] = 0;
      update['$unset'] = { lastError: 1, activatedAt: 1, uidValidity: 1, syncLeaseOwner: 1, syncLeaseUntil: 1 };
    }
    // tenantPlugin supplies the unique tenantId equality for the upsert.
    await this.mailboxes.findOneAndUpdate({}, update, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true });
    await this.audit.record(principal.id, 'email.mailbox.update', 'EmailMailbox', principal.tenantId,
      { enabled: input.enabled, passwordChanged: Boolean(input.password), tlsRequired: true });
    return this.mailbox(principal);
  }

  async contactAddresses(principal: EmailPrincipal, conversationId: string): Promise<{ emails: string[] }> {
    const conversation = await this.authorizedConversation(principal, conversationId);
    if (!principal.ability.can('read', subject('Contact', { tenantId: principal.tenantId }))) {
      throw new ForbiddenException('Permission denied');
    }
    const contact = await this.contacts.findOne({ _id: conversation.contactId, tenantId: principal.tenantId }).select('emails').lean();
    if (!contact) throw new NotFoundException('Contact not found');
    return { emails: contact.emails ?? [] };
  }

  async updateContactAddresses(principal: EmailPrincipal, conversationId: string, raw: unknown): Promise<{ emails: string[] }> {
    const input = contactEmailAddressesSchema.parse(raw);
    const conversation = await this.authorizedConversation(principal, conversationId);
    if (!principal.ability.can('update', subject('Contact', { tenantId: principal.tenantId }))) {
      throw new ForbiddenException('Permission denied');
    }
    const contact = await this.contacts.findOneAndUpdate({ _id: conversation.contactId, tenantId: principal.tenantId },
      { $set: { emails: input.emails } }, { new: true }).select('emails').lean();
    if (!contact) throw new NotFoundException('Contact not found');
    await this.audit.record(principal.id, 'email.contact.addresses.update', 'Contact', conversation.contactId.toString(),
      { conversationId, addressCount: input.emails.length });
    return { emails: contact.emails ?? [] };
  }

  async timeline(principal: EmailPrincipal, conversationId: string): Promise<EmailMessageView[]> {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'read');
    const conversation = await this.authorizedConversation(principal, conversationId);
    const records = await this.emailMessages.find({ tenantId: principal.tenantId, contactId: conversation.contactId,
      matchStatus: { $in: ['matched', 'manual'] }, status: { $in: ['received', 'queued', 'sending', 'sent', 'delivery_unknown', 'failed'] } })
      .sort({ timestamp: -1, _id: -1 }).limit(500).lean() as EmailDoc[];
    return records.reverse().map(asMessageView);
  }

  async reply(principal: EmailPrincipal, conversationId: string, raw: unknown): Promise<EmailMessageView> {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'send');
    const input = emailReplySchema.parse(raw);
    const conversation = await this.authorizedConversation(principal, conversationId);
    if (!principal.ability.can('send', subject('Message', {
      tenantId: principal.tenantId, accountId: conversation.accountId.toString()
    }))) throw new ForbiddenException('لا تملك صلاحية الرد على محادثة واتساب هذه');
    const contact = await this.contacts.findOne({ _id: conversation.contactId, tenantId: principal.tenantId }).lean() as ContactDoc | null;
    if (!contact || !contact.emails?.includes(input.to)) throw new BadRequestException('عنوان المستلم غير مسجل على جهة الاتصال');
    const previous = await this.emailMessages.findOne({ _id: input.emailMessageId, tenantId: principal.tenantId,
      contactId: conversation.contactId, matchStatus: { $in: ['matched', 'manual'] } }).lean() as EmailDoc | null;
    if (!previous) throw new NotFoundException('Email message not found');
    if ((previous.direction === 'in' && previous.fromEmail !== input.to) ||
      (previous.direction === 'out' && !previous.toEmails.includes(input.to))) {
      throw new BadRequestException('عنوان الرد لا يطابق طرف الرسالة المحددة');
    }
    const existing = await this.emailMessages.findOne({ tenantId: principal.tenantId, clientMessageId: input.clientMessageId }).lean() as EmailDoc | null;
    if (existing) {
      if (existing.contactId?.toString() !== conversation.contactId.toString() ||
        existing.conversationId?.toString() !== conversation._id.toString() || existing.sentByUserId?.toString() !== principal.id ||
        existing.text !== input.text || existing.toEmails[0] !== input.to ||
        existing.inReplyToEmailMessageId?.toString() !== previous._id.toString()) {
        throw new ConflictException('مفتاح الإرسال مستخدم لرسالة أخرى');
      }
      return asMessageView(existing);
    }
    const mailbox = await this.mailboxes.findOne({ tenantId: principal.tenantId, enabled: true }).lean();
    if (!mailbox) throw new ServiceUnavailableException('صندوق البريد غير مهيأ أو متوقف');
    const subjectLine = previous.subject.toLocaleLowerCase('en').startsWith('re:') ? previous.subject : `Re: ${previous.subject}`;
    let message;
    try { message = await this.emailMessages.create({ tenantId: conversation.tenantId, mailboxId: mailbox._id,
      direction: 'out', fromEmail: mailbox.fromAddress, fromName: mailbox.fromName, toEmails: [input.to],
      subject: subjectLine, text: input.text, timestamp: new Date(), contactId: conversation.contactId,
      conversationId: conversation._id, matchStatus: 'matched', exactCandidateContactIds: [conversation.contactId],
      status: 'queued', clientMessageId: input.clientMessageId, inReplyToEmailMessageId: previous._id,
      inReplyToMessageId: previous.messageId, sentByUserId: new Types.ObjectId(principal.id), attachments: [] }); }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 11000) {
        const raced = await this.emailMessages.findOne({ tenantId: principal.tenantId,
          clientMessageId: input.clientMessageId }).lean() as EmailDoc | null;
        if (raced && raced.contactId?.toString() === conversation.contactId.toString() &&
          raced.conversationId?.toString() === conversation._id.toString() && raced.sentByUserId?.toString() === principal.id &&
          raced.text === input.text && raced.toEmails[0] === input.to &&
          raced.inReplyToEmailMessageId?.toString() === previous._id.toString()) return asMessageView(raced);
        throw new ConflictException('مفتاح الإرسال مستخدم لرسالة أخرى');
      }
      throw error;
    }
    await this.audit.record(principal.id, 'email.message.send', 'EmailMessage', message._id.toString(),
      { conversationId, status: 'queued', channel: 'email' });
    return asMessageView(message.toObject() as EmailDoc);
  }

  async reviewQueue(principal: EmailPrincipal): Promise<EmailReviewView[]> {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'review');
    const rows = await this.emailMessages.find({ tenantId: principal.tenantId, direction: 'in',
      matchStatus: { $in: ['unmatched', 'ambiguous'] } }).sort({ timestamp: -1 }).limit(100).lean() as EmailDoc[];
    const visibleRows = await this.conversations.find({ $and: [
      { tenantId: principal.tenantId }, accessibleBy(principal.ability, 'read').ofType('Conversation')
    ] }).select('contactId').limit(10_000).lean();
    const visibleContactIds = new Set(visibleRows.map(row => row.contactId.toString()));
    const candidateIds = [...new Set(rows.flatMap(row => row.exactCandidateContactIds.map(id => id.toString())))]
      .filter(id => visibleContactIds.has(id)).map(id => new Types.ObjectId(id));
    const exactCandidates = candidateIds.length ? await this.contacts.find({ _id: { $in: candidateIds }, tenantId: principal.tenantId })
      .select('_id waId phoneE164 displayName pushName').lean() as ContactDoc[] : [];
    const exactMap = new Map(exactCandidates.map(contact => [contact._id.toString(), { contactId: contact._id.toString(), name: contactName(contact) }]));
    const domains = [...new Set(rows.map(row => row.fromEmail.split('@')[1] ?? '').filter(Boolean))];
    const suggestions = new Map<string, { contactId: string; name: string; email: string }[]>();
    const domainPatterns = domains.map(domain => new RegExp(`@${escapeRegex(domain)}$`, 'i'));
    const matches = visibleContactIds.size && domainPatterns.length ? await this.contacts.find({
      _id: { $in: [...visibleContactIds].map(id => new Types.ObjectId(id)) }, tenantId: principal.tenantId,
      emails: { $in: domainPatterns }
    }).select('_id waId phoneE164 displayName pushName emails').limit(1000).lean() as ContactDoc[] : [];
    for (const domain of domains) {
      const domainKey = domain.toLocaleLowerCase('en');
      suggestions.set(domainKey, matches.flatMap(contact => (contact.emails ?? [])
        .filter(email => email.split('@')[1]?.toLocaleLowerCase('en') === domainKey)
        .map(email => ({ contactId: contact._id.toString(), name: contactName(contact), email }))));
    }
    return rows.map(row => {
      const domain = row.fromEmail.split('@')[1]?.toLocaleLowerCase('en') ?? '';
      return { _id: row._id.toString(), fromEmail: row.fromEmail, fromName: row.fromName, subject: row.subject,
        text: row.text, timestamp: row.timestamp.toISOString(), matchStatus: row.matchStatus as 'unmatched' | 'ambiguous',
        exactCandidates: row.exactCandidateContactIds.flatMap(id => exactMap.get(id.toString()) ?? []),
        domainSuggestions: suggestions.get(domain) ?? [] };
    });
  }

  async reviewContacts(principal: EmailPrincipal, query: string): Promise<{ contactId: string; name: string; emails: string[] }[]> {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'review');
    const term = emailReviewContactsQuerySchema.parse({ q: query }).q;
    const visibleConversations = await this.conversations.find({ $and: [
      { tenantId: principal.tenantId }, accessibleBy(principal.ability, 'read').ofType('Conversation')
    ] }).select('contactId').limit(5000).lean();
    const conversations = [...new Set(visibleConversations.map(item => item.contactId.toString()))].map(id => new Types.ObjectId(id));
    const pattern = new RegExp(escapeRegex(term), 'i');
    const rows = await this.contacts.find({ _id: { $in: conversations }, tenantId: principal.tenantId,
      $or: [{ displayName: pattern }, { pushName: pattern }, { phoneE164: pattern }, { emails: pattern }] })
      .select('_id waId phoneE164 displayName pushName emails').sort({ displayName: 1 }).limit(30).lean() as ContactDoc[];
    return rows.map(contact => ({ contactId: contact._id.toString(), name: contactName(contact), emails: contact.emails ?? [] }));
  }

  async linkReviewed(principal: EmailPrincipal, id: string, raw: unknown): Promise<{ linked: true }> {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'review');
    const input = emailReviewLinkSchema.parse(raw);
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Email message not found');
    const record = await this.emailMessages.findOne({ _id: new Types.ObjectId(id), tenantId: principal.tenantId,
      direction: 'in', matchStatus: { $in: ['unmatched', 'ambiguous'] } }).lean() as EmailDoc | null;
    if (!record) throw new NotFoundException('Email message is no longer in the review queue');
    const contact = await this.contacts.findOne({ _id: new Types.ObjectId(input.contactId), tenantId: principal.tenantId }).lean() as ContactDoc | null;
    if (!contact) throw new NotFoundException('Contact not found');
    const visibleConversation = await this.conversations.findOne({ $and: [
      { tenantId: principal.tenantId, contactId: contact._id }, accessibleBy(principal.ability, 'read').ofType('Conversation')
    ] }).select('_id').lean();
    if (!visibleConversation) throw new NotFoundException('Contact not found');
    if (record.fromEmail.includes('@')) {
      await this.contacts.updateOne({ _id: contact._id, tenantId: principal.tenantId }, { $addToSet: { emails: record.fromEmail } });
    }
    await this.emailMessages.updateOne({ _id: record._id, tenantId: principal.tenantId, matchStatus: { $in: ['unmatched', 'ambiguous'] } },
      { $set: { contactId: contact._id, matchStatus: 'manual', exactCandidateContactIds: [contact._id] } });
    await this.audit.record(principal.id, 'email.review.link', 'EmailMessage', record._id.toString(), { contactId: contact._id.toString() });
    return { linked: true };
  }

  async openOriginal(principal: EmailPrincipal, conversationId: string, emailId: string) {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'read');
    const conversation = await this.authorizedConversation(principal, conversationId);
    const record = await this.emailMessages.findOne({ _id: emailId, tenantId: principal.tenantId,
      contactId: conversation.contactId, matchStatus: { $in: ['matched', 'manual'] } }).lean() as EmailDoc | null;
    if (!record?.sourceStorageKey || !record.sourceStorageDriver) throw new NotFoundException('Email source not found');
    return { ...(await this.storage.forDriver(record.sourceStorageDriver).open(record.sourceStorageKey)),
      mimeType: 'message/rfc822', fileName: `email-${record._id.toString()}.eml` };
  }

  async openAttachment(principal: EmailPrincipal, conversationId: string, emailId: string, attachmentId: string) {
    this.requireFeature(principal);
    this.requireEmailAction(principal, 'read');
    const conversation = await this.authorizedConversation(principal, conversationId);
    const record = await this.emailMessages.findOne({ _id: emailId, tenantId: principal.tenantId,
      contactId: conversation.contactId, matchStatus: { $in: ['matched', 'manual'] } }).lean() as EmailDoc | null;
    const attachment = record?.attachments.find(item => item._id.toString() === attachmentId);
    if (!record || !attachment) throw new NotFoundException('Email attachment not found');
    return { ...(await this.storage.forDriver(attachment.storageDriver).open(attachment.storageKey)),
      mimeType: attachment.mimeType, fileName: attachment.fileName };
  }
}
