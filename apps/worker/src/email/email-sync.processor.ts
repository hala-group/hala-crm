import { createHash, randomUUID } from 'node:crypto';
import { type Readable } from 'node:stream';
import { ImapFlow, type FetchMessageObject } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';
import { type Connection, Types } from 'mongoose';
import { decryptSecret } from '@hala/shared/secrets';
import { type FeatureFlags, isFeatureEnabled } from '@hala/shared';
import { type StorageRegistry } from '@hala/shared/storage';

interface WorkerMailbox extends Record<string, unknown> {
  _id: Types.ObjectId;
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
  updatedAt: Date;
  activatedAt?: Date;
  uidValidity?: string;
  lastUid: number;
  syncLeaseUntil?: Date;
}

interface WorkerContact extends Record<string, unknown> {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  emails?: string[];
  displayName?: string;
  pushName?: string;
  phoneE164?: string;
  waId?: string;
}

interface WorkerEmailMessage extends Record<string, unknown> {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  mailboxId: Types.ObjectId;
  direction: 'in' | 'out';
  fromEmail: string;
  fromName?: string;
  toEmails: string[];
  subject: string;
  text: string;
  timestamp: Date;
  status: 'received' | 'queued' | 'sending' | 'sent' | 'delivery_unknown' | 'failed';
  clientMessageId?: string;
  inReplyToMessageId?: string;
  inReplyToEmailMessageId?: Types.ObjectId;
  sentAt?: Date;
  messageId?: string;
  sendingStartedAt?: Date;
}

const LEASE_MS = 5 * 60_000;
const UID_BATCH_SIZE = 50;
const OUTBOX_BATCH_SIZE = 10;

function normalizedAddress(value: string | undefined): string {
  return value?.trim().toLocaleLowerCase('en') ?? '';
}

function safeFileName(value: string | undefined, fallback: string): string {
  const cleaned = [...(value ?? '')].filter(char => {
    const code = char.charCodeAt(0);
    return code >= 32 && code !== 127 && char !== '/' && char !== '\\';
  }).join('').trim().slice(0, 200);
  return cleaned || fallback;
}

function imapSecurity(port: number): { secure: boolean; doSTARTTLS: boolean } {
  return port === 143 ? { secure: false, doSTARTTLS: true } : { secure: true, doSTARTTLS: false };
}

function addresses(value: Awaited<ReturnType<typeof simpleParser>>['to']): string[] {
  const headers = value ? (Array.isArray(value) ? value : [value]) : [];
  return headers.flatMap(header => header.value.flatMap(item => item.address ? [normalizedAddress(item.address)] : []));
}

async function messageBuffer(value: Buffer | Readable): Promise<Buffer> {
  if (Buffer.isBuffer(value)) return value;
  const chunks: Buffer[] = [];
  for await (const chunk of value) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

export class EmailSyncProcessor {
  constructor(
    private readonly connection: Connection,
    private readonly storage: StorageRegistry,
    private readonly workerId: string,
    private readonly flags: FeatureFlags,
    private readonly encryptionKey: string
  ) {}

  async poll(): Promise<void> {
    const db = this.connection.db;
    if (!db) throw new Error('MONGO_NOT_READY');
    const now = new Date();
    const mailboxes = db.collection<WorkerMailbox>('email_mailboxes');
    const candidates = await mailboxes.find({ enabled: true, $or: [
      { syncLeaseUntil: { $exists: false } }, { syncLeaseUntil: { $lt: now } }
    ] }).sort({ updatedAt: 1 }).limit(20).toArray();
    for (const candidate of candidates) {
      if (!await this.featureEnabledForTenant(candidate.tenantId)) continue;
      const lease = await mailboxes.findOneAndUpdate({ _id: candidate._id, tenantId: candidate.tenantId, enabled: true, $or: [
        { syncLeaseUntil: { $exists: false } }, { syncLeaseUntil: { $lt: new Date() } }
      ] }, { $set: { syncLeaseOwner: this.workerId, syncLeaseUntil: new Date(Date.now() + LEASE_MS) } },
      { returnDocument: 'after' });
      if (!lease) continue;
      try {
        await this.syncMailbox(lease);
        await this.sendOutbox(lease);
      } catch {
        await mailboxes.updateOne({ _id: lease._id, tenantId: lease.tenantId, syncLeaseOwner: this.workerId }, { $set: {
          syncStatus: 'warning', lastError: 'تعذر الاتصال أو مزامنة البريد. ستتم المحاولة في الدورة التالية.'
        } });
      } finally {
        await mailboxes.updateOne({ _id: lease._id, tenantId: lease.tenantId, syncLeaseOwner: this.workerId }, { $unset: {
          syncLeaseOwner: 1, syncLeaseUntil: 1
        } });
      }
    }
  }

  private async featureEnabledForTenant(tenantId: Types.ObjectId): Promise<boolean> {
    const rule = this.flags['email-sync'];
    if (!rule?.enabled || (rule.tenantIds.length > 0 && !rule.tenantIds.includes(tenantId.toString()))) return false;
    if (rule.userIds.length === 0) return true;
    const allowedIds = rule.userIds.filter(id => Types.ObjectId.isValid(id)).map(id => new Types.ObjectId(id));
    if (!allowedIds.length) return false;
    const eligible = await this.connection.db!.collection('users').findOne({ tenantId, status: 'active', _id: { $in: allowedIds } });
    return Boolean(eligible && rule.userIds.some(userId => isFeatureEnabled(this.flags, 'email-sync', {
      tenantId: tenantId.toString(), userId
    })));
  }

  private async ensureCurrentLease(mailbox: WorkerMailbox): Promise<void> {
    const current = await this.connection.db!.collection<WorkerMailbox>('email_mailboxes').findOne({
      _id: mailbox._id, tenantId: mailbox.tenantId, syncLeaseOwner: this.workerId, updatedAt: mailbox.updatedAt
    });
    if (!current) throw new Error('EMAIL_CONFIGURATION_CHANGED');
  }

  private async syncMailbox(mailbox: WorkerMailbox): Promise<void> {
    const password = decryptSecret(mailbox.passwordEnc, this.encryptionKey);
    const client = new ImapFlow({ host: mailbox.host, port: mailbox.imapPort, ...imapSecurity(mailbox.imapPort),
      auth: { user: mailbox.username, pass: password }, logger: false, connectionTimeout: 15_000,
      greetingTimeout: 15_000, socketTimeout: 45_000, disableAutoIdle: true,
      tls: { minVersion: 'TLSv1.2' } });
    client.on('error', () => undefined);
    let connected = false;
    try {
      await client.connect();
      connected = true;
      await this.ensureCurrentLease(mailbox);
      const lock = await client.getMailboxLock('INBOX', { readOnly: true });
      try {
        const current = client.mailbox;
        if (!current || !current.uidValidity) throw new Error('IMAP mailbox state unavailable');
        const uidValidity = current.uidValidity.toString();
        const mailboxCollection = this.connection.db!.collection<WorkerMailbox>('email_mailboxes');
        if (!mailbox.activatedAt || !mailbox.uidValidity) {
          await mailboxCollection.updateOne({ _id: mailbox._id, tenantId: mailbox.tenantId, syncLeaseOwner: this.workerId }, { $set: {
            activatedAt: new Date(), uidValidity, lastUid: Math.max(0, current.uidNext - 1), syncStatus: 'connected',
            lastSyncAt: new Date()
          }, $unset: { lastError: 1 } });
          return;
        }
        let cursor = mailbox.lastUid;
        if (mailbox.uidValidity !== uidValidity) {
          cursor = 0;
          await mailboxCollection.updateOne({ _id: mailbox._id, tenantId: mailbox.tenantId, syncLeaseOwner: this.workerId }, { $set: {
            uidValidity, lastUid: cursor, syncStatus: 'connected'
          } });
        }
        const upperUid = current.uidNext - 1;
        const startUid = cursor + 1;
        if (upperUid < startUid) {
          await mailboxCollection.updateOne({ _id: mailbox._id, tenantId: mailbox.tenantId, syncLeaseOwner: this.workerId }, { $set: {
            syncStatus: 'connected', lastSyncAt: new Date()
          }, $unset: { lastError: 1 } });
          return;
        }
        const endUid = Math.min(upperUid, startUid + UID_BATCH_SIZE - 1);
        for await (const message of client.fetch(`${startUid}:${endUid}`, {
          uid: true, source: true, flags: true, internalDate: true
        }, { uid: true })) {
          await this.persistInbound(mailbox, uidValidity, message);
          await mailboxCollection.updateOne({ _id: mailbox._id, tenantId: mailbox.tenantId, syncLeaseOwner: this.workerId }, { $set: {
            uidValidity, lastUid: message.uid, syncStatus: 'connected', lastSyncAt: new Date(),
            syncLeaseUntil: new Date(Date.now() + LEASE_MS)
          }, $unset: { lastError: 1 } });
        }
        await mailboxCollection.updateOne({ _id: mailbox._id, tenantId: mailbox.tenantId, syncLeaseOwner: this.workerId }, {
          $set: { uidValidity, lastUid: endUid, syncStatus: 'connected', lastSyncAt: new Date(),
            syncLeaseUntil: new Date(Date.now() + LEASE_MS) }, $unset: { lastError: 1 }
        });
      } finally {
        lock.release();
      }
    } finally {
      if (connected) await client.logout().catch(() => undefined);
      else client.close();
    }
  }

  private async persistInbound(mailbox: WorkerMailbox, uidValidity: string, message: FetchMessageObject): Promise<void> {
    await this.ensureCurrentLease(mailbox);
    const db = this.connection.db!;
    const emailMessages = db.collection<WorkerEmailMessage>('email_messages');
    if (!message.source) throw new Error('IMAP source was not returned');
    const sourceHash = createHash('sha256').update(message.source).digest('hex');
    const existing = await emailMessages.findOne({ tenantId: mailbox.tenantId, mailboxId: mailbox._id, sourceHash });
    if (existing) return;

    const internalDate = message.internalDate ? new Date(message.internalDate) : new Date();
    if (mailbox.activatedAt && internalDate < mailbox.activatedAt) return;
    const parsed = await simpleParser(message.source, { skipImageLinks: true });
    const sender = parsed.from?.value.find(item => item.address);
    const fromEmail = normalizedAddress(sender?.address);
    const contacts = fromEmail ? await db.collection<WorkerContact>('contacts').find({
      tenantId: mailbox.tenantId, emails: fromEmail
    }).limit(2).toArray() : [];
    const contact = contacts.length === 1 ? contacts[0] : undefined;
    const contactCandidates = contacts.map(item => item._id);
    const rootKey = `${mailbox.tenantId.toString()}/email/${randomUUID()}`;
    const sourceStorageKey = `${rootKey}/original`;
    await this.storage.put(sourceStorageKey, message.source, 'message/rfc822');
    const attachments: Array<{ _id: Types.ObjectId; fileName: string; mimeType: string; size: number;
      storageKey: string; storageDriver: string }> = [];
    try {
      for (const attachment of parsed.attachments) {
        const id = new Types.ObjectId();
        const fileName = safeFileName(attachment.filename, `attachment-${id.toString()}`);
        const mimeType = attachment.contentType || 'application/octet-stream';
        const storageKey = `${rootKey}/attachment-${id.toString()}`;
        await this.storage.put(storageKey, attachment.content, mimeType);
        attachments.push({ _id: id, fileName, mimeType, size: attachment.size,
          storageKey, storageDriver: this.storage.defaultDriver });
      }
      const row = {
        tenantId: mailbox.tenantId, mailboxId: mailbox._id, uidValidity, uid: message.uid, sourceHash,
        messageId: parsed.messageId, direction: 'in' as const, fromEmail,
        fromName: sender?.name || undefined, toEmails: addresses(parsed.to), subject: parsed.subject ?? '',
        text: parsed.text ?? '', timestamp: internalDate, isRead: message.flags?.has('\\Seen') ?? false,
        mailboxFolder: 'INBOX', sourceStorageKey, sourceStorageDriver: this.storage.defaultDriver,
        attachments, contactId: contact?._id, matchStatus: contact ? 'matched' : contacts.length ? 'ambiguous' : 'unmatched',
        exactCandidateContactIds: contactCandidates, status: 'received' as const, createdAt: new Date(), updatedAt: new Date()
      };
      try {
        await db.collection('email_messages').insertOne(row);
      } catch (error) {
        await this.storage.delete(sourceStorageKey).catch(() => undefined);
        for (const attachment of attachments) await this.storage.delete(attachment.storageKey).catch(() => undefined);
        if (error instanceof Error && 'code' in error && error.code === 11000) return;
        throw error;
      }
    } catch (error) {
      await this.storage.delete(sourceStorageKey).catch(() => undefined);
      for (const attachment of attachments) await this.storage.delete(attachment.storageKey).catch(() => undefined);
      throw error;
    }
  }

  private async sendOutbox(mailbox: WorkerMailbox): Promise<void> {
    const db = this.connection.db!;
    const messages = db.collection<WorkerEmailMessage>('email_messages');
    await messages.updateMany({ tenantId: mailbox.tenantId, mailboxId: mailbox._id, status: 'sending',
      sendingStartedAt: { $lt: new Date(Date.now() - LEASE_MS) } }, { $set: {
      status: 'delivery_unknown', updatedAt: new Date()
    } });
    for (let index = 0; index < OUTBOX_BATCH_SIZE; index++) {
      const message = await messages.findOneAndUpdate({ tenantId: mailbox.tenantId, mailboxId: mailbox._id,
        direction: 'out', status: 'queued' }, { $set: { status: 'sending', sendingStartedAt: new Date(), updatedAt: new Date() } },
      { sort: { createdAt: 1 }, returnDocument: 'after' });
      if (!message) return;
      try { await this.ensureCurrentLease(mailbox); }
      catch {
        await messages.updateOne({ _id: message._id, tenantId: mailbox.tenantId, mailboxId: mailbox._id,
          status: 'sending' }, { $set: { status: 'queued', updatedAt: new Date() }, $unset: { sendingStartedAt: 1 } });
        return;
      }
      try {
        const password = decryptSecret(mailbox.passwordEnc, this.encryptionKey);
        const content = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
        const compiled = await content.sendMail({ from: { name: mailbox.fromName ?? '', address: mailbox.fromAddress },
          to: message.toEmails, subject: message.subject.replace(/[\r\n]+/g, ' ').slice(0, 500), text: message.text,
          ...(message.inReplyToMessageId ? { inReplyTo: message.inReplyToMessageId,
            references: [message.inReplyToMessageId] } : {}) });
        content.close();
        const rawMessage = await messageBuffer(compiled.message);
        const transport = nodemailer.createTransport({ host: mailbox.smtpHost, port: mailbox.smtpPort,
          secure: mailbox.smtpPort === 465, requireTLS: true, tls: { minVersion: 'TLSv1.2' },
          connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 45_000,
          auth: { user: mailbox.username, pass: password } });
        try {
          const info = await transport.sendMail({ raw: rawMessage,
            envelope: { from: mailbox.fromAddress, to: message.toEmails } });
          if (!info.accepted.length) {
            await messages.updateOne({ _id: message._id, tenantId: mailbox.tenantId, mailboxId: mailbox._id, status: 'sending' }, { $set: {
              status: 'delivery_unknown', updatedAt: new Date()
            }, $unset: { sendingStartedAt: 1 } });
            continue;
          }
          const sentAt = new Date();
          await messages.updateOne({ _id: message._id, tenantId: mailbox.tenantId, mailboxId: mailbox._id, status: 'sending' }, { $set: {
            status: 'sent', sentAt, messageId: info.messageId, updatedAt: sentAt
          }, $unset: { sendingStartedAt: 1 } });
          try { await this.appendSentCopy(mailbox, rawMessage, sentAt); }
          catch {
            await db.collection('email_mailboxes').updateOne({ _id: mailbox._id, tenantId: mailbox.tenantId }, { $set: {
              syncStatus: 'warning', lastError: 'تعذر حفظ نسخة الإرسال في مجلد الرسائل المرسلة.'
            } });
          }
        } finally { transport.close(); }
      } catch {
        await messages.updateOne({ _id: message._id, tenantId: mailbox.tenantId, mailboxId: mailbox._id, status: 'sending' }, { $set: {
          status: 'delivery_unknown', updatedAt: new Date()
        }, $unset: { sendingStartedAt: 1 } });
      }
    }
  }

  private async appendSentCopy(mailbox: WorkerMailbox, source: Buffer, sentAt: Date): Promise<void> {
    const password = decryptSecret(mailbox.passwordEnc, this.encryptionKey);
    const client = new ImapFlow({ host: mailbox.host, port: mailbox.imapPort, ...imapSecurity(mailbox.imapPort),
      auth: { user: mailbox.username, pass: password }, logger: false, connectionTimeout: 15_000,
      greetingTimeout: 15_000, socketTimeout: 30_000, disableAutoIdle: true, tls: { minVersion: 'TLSv1.2' } });
    client.on('error', () => undefined);
    let connected = false;
    try {
      await client.connect();
      connected = true;
      const folders = await client.list();
      const sentFolder = folders.find(folder => folder.specialUse?.toLocaleLowerCase('en') === '\\sent')?.path ?? 'Sent';
      const result = await client.append(sentFolder, source, ['\\Seen'], sentAt);
      if (!result) throw new Error('IMAP sent folder append was not accepted');
    } finally {
      if (connected) await client.logout().catch(() => undefined);
      else client.close();
    }
  }
}
