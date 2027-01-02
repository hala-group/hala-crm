import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { InjectRepository, Repository, runAsSystem } from '../../database';
import { EmailMailbox, EmailMessage } from '../../modules/emails/entities/email.entities';
import { mailErrorCode, MailTransport, NotSentError } from '../../modules/emails/mail-transport';
import { accessOf, UnreadablePasswordError } from '../../modules/emails/mailbox-access';

const RETRY_MS = 60_000;
/** After this long the customer would be surprised by the reply. */
const STALE_MS = 60 * 60_000;
/** Sending takes seconds. An engine that has not finished by now has stopped. */
const LOST_MS = 5 * 60_000;

/** Sends the replies that wait in the database. None is sent twice. */
@Injectable()
export class EmailRepliesService {
  private readonly logger = new Logger(EmailRepliesService.name);
  private readonly busy = new Set<string>();

  constructor(
    @InjectRepository(EmailMailbox) private readonly mailboxes: Repository<EmailMailbox>,
    @InjectRepository(EmailMessage) private readonly messages: Repository<EmailMessage>,
    private readonly transport: MailTransport,
    private readonly config: ConfigService,
  ) {}

  async sendPending(): Promise<void> {
    await runAsSystem(async () => {
      const now = Date.now();
      const { model } = this.messages;
      await model.updateMany({ status: 'sending', sending_at: { $lt: new Date(now - LOST_MS) } }, { $set: { status: 'unknown' } });
      await model.updateMany(
        { status: 'queued', sent_at: { $lt: new Date(now - STALE_MS) } }, { $set: { status: 'failed', error: 'not_reachable' } });
      const mailboxIds = (await model.distinct('mailbox_id', { status: 'queued' })).map(String);
      await Promise.allSettled(mailboxIds.map((id) => this.sendFrom(id)));
    });
  }

  private async sendFrom(id: string): Promise<void> {
    if (this.busy.has(id)) return;
    this.busy.add(id);
    try {
      for (;;) {
        const mailbox = await this.mailboxes.findOne({ where: { id, is_active: true } });
        const claimed = mailbox && (await this.messages.model.findOneAndUpdate(
          { mailbox_id: id, status: 'queued', $or: [{ retry_at: null }, { retry_at: { $lte: new Date() } }] },
          { $set: { status: 'sending', sending_at: new Date() } },
          { sort: { sent_at: 1 }, projection: { _id: 1 } },
        ).lean());
        if (!claimed) return;
        const reply = (await this.messages.findOne({ where: { id: String(claimed._id) } }))!;
        await this.send(mailbox, reply);
      }
    } finally {
      this.busy.delete(id);
    }
  }

  private async send(mailbox: EmailMailbox, reply: EmailMessage): Promise<void> {
    const finish = (changes: Partial<EmailMessage>) => this.messages.update({ id: reply.id, status: 'sending' }, changes);
    const original = reply.reply_to_id ? await this.messages.findOne({ where: { id: reply.reply_to_id } }) : null;
    try {
      const access = accessOf(mailbox, this.config);
      const { raw, messageId } = await compose(mailbox, reply, original?.message_id);
      await this.transport.send(access, { from: mailbox.from_address, to: reply.to_addresses, raw });
      await finish({ status: 'sent', message_id: messageId });
      await this.transport.saveSent(access, raw, reply.sent_at).catch(async (error) => {
        this.logger.warn(`Reply ${reply.id} was sent, but no copy was kept: ${mailErrorCode(error)}`);
        await this.messages.update({ id: reply.id }, { error: 'copy_not_saved' });
      });
    } catch (error: any) {
      this.logger.warn(`Reply ${reply.id} was not sent: ${mailErrorCode(error)}`);
      if (error instanceof UnreadablePasswordError) await finish({ status: 'failed', error: 'not_reachable' });
      else if (!(error instanceof NotSentError)) await finish({ status: 'unknown' });
      else if (error.temporary) await finish({ status: 'queued', retry_at: new Date(Date.now() + RETRY_MS) });
      else await finish({ status: 'failed', error: 'rejected' });
    }
  }
}

async function compose(mailbox: EmailMailbox, reply: EmailMessage, answered?: string | null) {
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const { message, messageId } = await composer.sendMail({
    from: { name: mailbox.from_name ?? '', address: mailbox.from_address },
    to: reply.to_addresses,
    subject: reply.subject.replace(/[\r\n]+/g, ' '),
    text: reply.text,
    date: reply.sent_at,
    ...(answered ? { inReplyTo: answered, references: [answered] } : {}),
  });
  return { raw: message as Buffer, messageId };
}
