import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { type ParsedMail, simpleParser } from 'mailparser';
import { fileStore } from '../../common/storage';
import { SecretBox } from '../../common/utils/secret-box.util';
import { InjectRepository, Repository, runAsSystem, runAsTenant } from '../../database';
import { addToDomain } from '../../modules/customers/customer-domains';
import { Customer } from '../../modules/customers/entities/customer.entity';
import { cleanAddress, customersWithEmail } from '../../modules/emails/email-customers';
import { type EmailAttachment, EmailMailbox, EmailMessage, type MailboxError } from '../../modules/emails/entities/email.entities';
import { LeaseService } from '../lease.service';
import { type Inbox, type ListedEmail, mailErrorCode, MailLoginError, MailTransport } from './mail-transport';

const LEASE_MS = 5 * 60_000;
const BATCH = 50;
/** How far the clock of a mail server may be behind. A new e-mail must not be taken for an old one. */
const CLOCK_MS = 15 * 60_000;
/** Larger ones are only announced, because the whole message is held in memory. */
export const MAX_EMAIL_BYTES = 40 * 1024 * 1024;
const MAX_TEXT = 100_000;

export class UnreadablePasswordError extends Error {}
/** The settings were changed, or another engine took over. Whoever did so goes on. */
class InterruptedError extends Error {}

export function accessOf(mailbox: EmailMailbox, config: ConfigService) {
  try {
    return { ...mailbox, password: new SecretBox(config.get<string>('WHATSAPP_ENCRYPTION_KEY')).decrypt(mailbox.password) };
  } catch {
    throw new UnreadablePasswordError('The password cannot be decrypted with WHATSAPP_ENCRYPTION_KEY');
  }
}

const addressesOf = (header: ParsedMail['to']): string[] =>
  [header ?? []].flat().flatMap(({ value }) => value.map(({ address }) => cleanAddress(address))).filter(Boolean);

/** The parser turns HTML into text only when the e-mail consists of nothing else. */
async function textOf({ text, html }: ParsedMail): Promise<string> {
  if (text?.trim() || !html) return text ?? '';
  const alone = await simpleParser(`Content-Type: text/html; charset=utf-8\r\n\r\n${html}`, { skipImageLinks: true });
  return alone.text ?? '';
}

const fileName = (name: string | undefined, index: number): string =>
  // eslint-disable-next-line no-control-regex
  name?.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 200) || `attachment-${index + 1}`;

/** Takes over what arrives in the mailboxes. Nothing on the mail servers is changed. */
@Injectable()
export class EmailSyncService {
  private readonly logger = new Logger(EmailSyncService.name);

  constructor(
    @InjectRepository(EmailMailbox) private readonly mailboxes: Repository<EmailMailbox>,
    @InjectRepository(EmailMessage) private readonly messages: Repository<EmailMessage>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    private readonly transport: MailTransport,
    private readonly leases: LeaseService,
    private readonly config: ConfigService,
  ) {}

  /** Looks into every mailbox. They do not wait for each other. */
  async sync(): Promise<void> {
    const mailboxes = await runAsSystem(() => this.mailboxes.find({ where: { is_active: true } }));
    await Promise.allSettled(mailboxes.map(({ id }) => this.syncOne(id)));
  }

  private async syncOne(id: string): Promise<void> {
    const mailbox = await this.lease(id);
    if (!mailbox) return;
    try {
      await this.transport.readInbox(accessOf(mailbox, this.config), (inbox) => this.takeOver(mailbox, inbox));
      await this.update(mailbox, { error: null, synced_at: new Date(), lease_until: null });
    } catch (error: any) {
      if (error instanceof InterruptedError) return;
      this.logger.warn(`Mailbox ${id} was not read: ${mailErrorCode(error)}`);
      const reason: MailboxError =
        error instanceof MailLoginError ? 'login' : error instanceof UnreadablePasswordError ? 'password_unreadable' : 'connection';
      await this.update(mailbox, { error: reason, lease_until: null }).catch(() => undefined);
    }
  }

  private async takeOver(mailbox: EmailMailbox, inbox: Inbox): Promise<void> {
    const { uidValidity: uid_validity, nextUid } = inbox;
    let { last_uid } = mailbox;
    if (!mailbox.activated_at || !mailbox.uid_validity) {
      // The mailbox is new here, and what it already held stays there.
      await this.update(mailbox, { activated_at: new Date(), uid_validity, last_uid: nextUid - 1 });
      return;
    }
    if (mailbox.uid_validity !== uid_validity) {
      last_uid = 0;
      await this.update(mailbox, { uid_validity, last_uid });
    }
    // Only after the server has numbered its messages anew can older ones appear here.
    const oldest = new Date(mailbox.activated_at.getTime() - CLOCK_MS);
    let [stored, skipped] = [0, 0];
    while (last_uid < nextUid - 1) {
      const end = Math.min(nextUid - 1, last_uid + BATCH);
      for (const listed of await inbox.list(last_uid + 1, end)) {
        if (listed.receivedAt >= oldest) {
          await this.store(mailbox, inbox, listed);
          stored++;
        } else skipped++;
        await this.update(mailbox, { last_uid: listed.uid, lease_until: new Date(Date.now() + LEASE_MS) });
      }
      last_uid = end;
      await this.update(mailbox, { last_uid });
    }
    if (stored + skipped) this.logger.log(`Mailbox ${mailbox.id}: ${stored} e-mails read, ${skipped} from before it was added`);
  }

  private async store(mailbox: EmailMailbox, inbox: Inbox, { uid, size, receivedAt }: ListedEmail): Promise<void> {
    const isTooLarge = size > MAX_EMAIL_BYTES;
    const source = await inbox.read(uid, isTooLarge);
    if (!source) return;
    const { tenant_id, domain_id, id: mailbox_id } = mailbox;
    const key = createHash('sha256').update(source).digest('hex');
    await runAsTenant(tenant_id, async () => {
      if (await this.messages.count({ where: { tenant_id, mailbox_id, key } })) return;
      const parsed = await simpleParser(source, { skipImageLinks: true });
      const sender = parsed.from?.value.find(({ address }) => address);
      const from_address = cleanAddress(sender?.address);
      const owners = await customersWithEmail(this.customers, tenant_id, from_address);
      const customer = owners.length === 1 ? owners[0] : null;

      const files: string[] = [];
      const keep = async (bytes: Buffer): Promise<string> => {
        const file = `emails/${randomUUID()}`;
        files.push(file);
        await fileStore().write(file, bytes);
        return file;
      };
      try {
        const attachments: EmailAttachment[] = [];
        for (const [index, { filename, contentType, content }] of parsed.attachments.entries())
          attachments.push({ name: fileName(filename, index), mime: contentType, size: content.length, file: await keep(content) });
        const source_file = isTooLarge ? null : await keep(source);
        if (customer) await addToDomain(this.customers, customer, domain_id);
        await this.messages.save(this.messages.create({
          tenant_id, domain_id, mailbox_id, key, direction: 'in', status: 'received', customer_id: customer?.id ?? null,
          from_address, from_name: sender?.name?.slice(0, 200) || null, to_addresses: addressesOf(parsed.to).slice(0, 50),
          subject: (parsed.subject ?? '').slice(0, 1_000), text: (await textOf(parsed)).trim().slice(0, MAX_TEXT), sent_at: receivedAt,
          message_id: parsed.messageId?.slice(0, 1_000) ?? null, source_file, attachments, error: isTooLarge ? 'too_large' : null,
        }));
      } catch (error) {
        await Promise.allSettled(files.map((file) => fileStore().remove(file)));
        if ((error as { code?: unknown }).code !== 11000) throw error;
      }
    });
  }

  private async lease(id: string): Promise<EmailMailbox | null> {
    const now = new Date();
    return runAsSystem(async () => {
      const { modifiedCount } = await this.mailboxes.model.updateOne(
        { _id: id, is_active: true, $or: [{ lease_until: null }, { lease_until: { $lt: now } }] },
        { $set: { lease_owner: this.leases.workerId, lease_until: new Date(now.getTime() + LEASE_MS) } },
      );
      return modifiedCount ? this.mailboxes.findOne({ where: { id } }) : null;
    });
  }

  private async update({ id, revision }: EmailMailbox, changes: Partial<EmailMailbox>): Promise<void> {
    const { affected } = await runAsSystem(() =>
      this.mailboxes.update({ id, revision, is_active: true, lease_owner: this.leases.workerId }, changes));
    if (!affected) throw new InterruptedError('The mailbox was changed');
  }
}
