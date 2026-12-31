import { Inject, Injectable, Logger } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { InjectRepository, LessThan, LessThanOrEqual, MoreThan, Repository, runAsSystem, runAsTenant } from '../database';
import { fileStore } from '../common/storage';
import { mediaPath } from '../common/utils/media.util';
import { Conversation } from '../modules/inbox/entities/conversation.entity';
import { Message, MessageContentType, MessageStatus } from '../modules/inbox/entities/message.entity';
import { EngineEvents } from './events.service';
import {
  type OutgoingMessage, PermanentSendError, type ProviderAccount, type ProviderSession, WHATSAPP_PROVIDER, type WhatsAppProvider,
} from './providers/whatsapp-provider';

const MAX_TRIES = 5;
/** A message that has waited this long would surprise the customer. */
const STALE_MS = 60 * 60_000;

const refusals: Record<PermanentSendError['reason'], string> = {
  not_on_whatsapp: 'هذا الرقم ليس على واتساب',
  rejected: 'رفض واتساب إرسال الرسالة إلى هذا الرقم',
  file_missing: 'ملف الرسالة غير موجود على الخادم',
  unsupported: 'هذا النوع من الرسائل غير مدعوم',
};

/** Sends the messages that wait in the database. */
@Injectable()
export class OutboundService {
  private readonly logger = new Logger(OutboundService.name);
  private readonly sending = new Set<string>();
  /** Random pauses between messages, because numbers that send like a machine get banned. */
  pauseMs = { min: 500, max: 1500 };

  constructor(
    @InjectRepository(Message)
    private readonly messages: Repository<Message>,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    private readonly events: EngineEvents,
    @Inject(WHATSAPP_PROVIDER)
    private readonly provider: WhatsAppProvider,
  ) {}

  /**
   * Sends everything that waits for a number, one message at a time in the order it was written.
   * A crash in the middle leaves the message waiting; it then goes out again under the same ID, which
   * WhatsApp shows only once.
   */
  async sendPending({ id, tenantId }: ProviderAccount, session: ProviderSession, isActive: () => Promise<boolean>): Promise<void> {
    if (this.sending.has(id)) return;
    this.sending.add(id);
    try {
      await runAsTenant(tenantId, async () => {
        const waiting = { tenant_id: tenantId, whatsapp_account_id: id, status: MessageStatus.PENDING };
        for (;;) {
          const fresh = new Date(Date.now() - STALE_MS);
          const message = await this.messages.findOne({
            where: { ...waiting, created_at: MoreThan(fresh), or: [{ retry_at: null }, { retry_at: LessThanOrEqual(new Date()) }] },
            order: { created_at: 'ASC' },
          });
          if (!message || !(await isActive())) return;
          await this.send(message, session);
          await delay(this.pauseMs.min + Math.random() * (this.pauseMs.max - this.pauseMs.min));
        }
      });
    } finally {
      this.sending.delete(id);
    }
  }

  /** Gives up on messages that waited too long, for example because the phone was off. */
  async failStale(): Promise<void> {
    const stale = await runAsSystem(() => this.messages.find({
      where: { status: MessageStatus.PENDING, created_at: LessThan(new Date(Date.now() - STALE_MS)) }, take: 100,
    }));
    for (const message of stale) await this.fail(message, 'لم تُرسل خلال ساعة لأن الرقم لم يكن متصلاً');
  }

  async payloadOf({ id, tenantId }: ProviderAccount, whatsapp_message_id: string): Promise<string | null> {
    const message = await this.messages.findOne({ where: { tenant_id: tenantId, whatsapp_account_id: id, whatsapp_message_id } });
    return message?.sent_payload ?? null;
  }

  private async send(message: Message, session: ProviderSession): Promise<void> {
    const key = { id: message.id, tenant_id: message.tenant_id };
    try {
      if (!this.provider.capabilities.has(message.content_type)) throw new PermanentSendError('unsupported');
      const sent_payload = await session.send(await this.prepare(message));
      await this.messages.update(key, { sent_payload, retry_at: null });
      // A report that it was delivered may already have arrived.
      const { affected } = await this.messages.update({ ...key, status: MessageStatus.PENDING }, { status: MessageStatus.SENT });
      if (affected) await this.events.publish(message.tenant_id, 'message_status', message.id);
    } catch (error: any) {
      const attempts = message.attempts + 1;
      this.logger.warn(`Message ${message.id} was not sent (try ${attempts}): ${error?.message}`);
      if (error instanceof PermanentSendError) await this.fail(message, refusals[error.reason]);
      else if (attempts >= MAX_TRIES) await this.fail(message, 'تعذر إرسال الرسالة، حاول مرة أخرى');
      else await this.messages.update(key, { attempts, retry_at: new Date(Date.now() + 2_000 * 2 ** attempts) });
    }
  }

  private async prepare(message: Message): Promise<OutgoingMessage> {
    const conversation = await this.conversations.findOne({
      where: { id: message.conversation_id, tenant_id: message.tenant_id },
    });
    const base = {
      id: message.whatsapp_message_id, address: conversation!.phone_number, type: message.content_type, text: message.content,
    };
    if (message.content_type === MessageContentType.TEXT) return base;
    const bytes = message.media_file && (await fileStore().read(mediaPath(message.media_file)));
    if (!bytes) throw new PermanentSendError('file_missing');
    return { ...base, media: { bytes, mime: message.media_mime!, name: message.media_name! } };
  }

  private async fail(message: Message, error: string): Promise<void> {
    const waiting = { id: message.id, tenant_id: message.tenant_id, status: MessageStatus.PENDING };
    const { affected } = await this.messages.update(waiting, { status: MessageStatus.FAILED, error });
    if (affected) await this.events.publish(message.tenant_id, 'message_status', message.id);
  }
}
