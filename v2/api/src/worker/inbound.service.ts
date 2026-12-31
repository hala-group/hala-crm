import { Injectable, Logger } from '@nestjs/common';
import { In, InjectRepository, Repository, runAsTenant } from '../database';
import { MAX_MEDIA_BYTES, storeMedia } from '../common/utils/media.util';
import { Conversation, ConversationStatus } from '../modules/inbox/entities/conversation.entity';
import { MediaState, Message, MessageDirection, MessageStatus } from '../modules/inbox/entities/message.entity';
import { ConversationOpener } from '../modules/whatsapp/conversation-opener.service';
import { WhatsappAccount } from '../modules/whatsapp/entities/whatsapp-account.entity';
import { EngineEvents } from './events.service';
import type { MediaSource, ProviderAccount, ProviderSession, ReceivedMessage } from './providers/whatsapp-provider';

/** Messages younger than this arrived live. Their time is that of arrival, which keeps them in order with replies. */
const LIVE_MS = 30_000;
const MAX_DOWNLOADS = 8;
const DOWNLOADS_AT_ONCE = 3;

/** Stores what WhatsApp delivers. */
@Injectable()
export class InboundService {
  private readonly logger = new Logger(InboundService.name);
  private readonly downloading = new Set<string>();

  constructor(
    @InjectRepository(WhatsappAccount)
    private readonly accounts: Repository<WhatsappAccount>,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    @InjectRepository(Message)
    private readonly messages: Repository<Message>,
    private readonly opener: ConversationOpener,
    private readonly events: EngineEvents,
  ) {}

  /** A message that is already stored, such as one sent from here, is left as it is. */
  async receive({ id: accountId, tenantId }: ProviderAccount, received: ReceivedMessage): Promise<void> {
    await runAsTenant(tenantId, async () => {
      const key = { tenant_id: tenantId, whatsapp_account_id: accountId, whatsapp_message_id: received.id };
      if (await this.messages.count({ where: key })) return;
      const account = await this.accounts.findOne({ where: { id: accountId, tenant_id: tenantId } });
      if (!account) return;
      const conversation = await this.opener.open(account, received.address, received.name);

      const now = new Date();
      const isLive = now.getTime() - received.sentAt.getTime() < LIVE_MS;
      const { media } = received;
      const tooLarge = (media?.size ?? 0) > MAX_MEDIA_BYTES;
      try {
        const id = await this.messages.transaction(async () => {
          const message = await this.messages.save(this.messages.create({
            ...key,
            conversation_id: conversation.id,
            direction: received.outgoing ? MessageDirection.OUTBOUND : MessageDirection.INBOUND,
            status: received.outgoing ? MessageStatus.SENT : MessageStatus.DELIVERED,
            content_type: received.type,
            content: received.text,
            created_at: isLive ? now : received.sentAt,
            ...(media && {
              media_state: tooLarge ? MediaState.FAILED : MediaState.PENDING,
              media_source: tooLarge ? null : media,
              media_name: media.name?.slice(0, 255),
              media_mime: media.mime.slice(0, 150),
            }),
          }));
          const current = (await this.conversations.findOne({ where: { id: conversation.id, tenant_id: tenantId } }))!;
          if (!current.last_message_at || current.last_message_at < message.created_at) current.last_message_at = message.created_at;
          // Whoever answers from the phone has read the conversation there.
          current.unread_count = received.outgoing ? 0 : (current.unread_count ?? 0) + 1;
          current.status = ConversationStatus.OPEN;
          await this.conversations.save(current);
          return message.id;
        });
        await this.events.publish(tenantId, 'message', id);
      } catch (error: any) {
        // The same message was delivered twice at the same moment.
        if (error?.code !== 11000) throw error;
      }
    });
  }

  /** A status never goes back, although reports of it may arrive out of order. */
  async updateStatus(
    { id, tenantId }: ProviderAccount, messageId: string, status: MessageStatus.DELIVERED | MessageStatus.READ,
  ): Promise<void> {
    const { PENDING, SENT, DELIVERED, FAILED } = MessageStatus;
    const earlier = [PENDING, SENT, FAILED, ...(status === MessageStatus.READ ? [DELIVERED] : [])];
    await runAsTenant(tenantId, async () => {
      const where = {
        tenant_id: tenantId, whatsapp_account_id: id, whatsapp_message_id: messageId, direction: MessageDirection.OUTBOUND,
      };
      const { affected } = await this.messages.update({ ...where, status: In(earlier) }, { status, error: null });
      if (!affected) return;
      const message = await this.messages.findOne({ where });
      if (message) await this.events.publish(tenantId, 'message_status', message.id);
    });
  }

  /** Fetches files that are not here yet, also those that an earlier run of the engine left behind. */
  async downloadPending({ id: accountId, tenantId }: ProviderAccount, session: ProviderSession): Promise<void> {
    if (this.downloading.has(accountId)) return;
    this.downloading.add(accountId);
    try {
      await runAsTenant(tenantId, async () => {
        const due = { tenant_id: tenantId, whatsapp_account_id: accountId, media_state: MediaState.PENDING };
        const waiting = await this.messages.find({ where: due, order: { created_at: 'ASC' }, take: 50 });
        const ready = waiting.filter(({ retry_at }) => !retry_at || retry_at.getTime() <= Date.now());
        for (let start = 0; start < ready.length; start += DOWNLOADS_AT_ONCE)
          await Promise.all(ready.slice(start, start + DOWNLOADS_AT_ONCE).map((message) => this.download(message, session)));
      });
    } finally {
      this.downloading.delete(accountId);
    }
  }

  private async download(message: Message, session: ProviderSession): Promise<void> {
    const key = { id: message.id, tenant_id: message.tenant_id };
    try {
      const source = message.media_source as MediaSource;
      const media_file = await storeMedia(await session.download(source), source.mime, source.name);
      await this.messages.update(key, { media_file, media_state: MediaState.READY, media_source: null, retry_at: null });
    } catch (error: any) {
      const attempts = message.attempts + 1;
      this.logger.warn(`File of message ${message.id} was not downloaded (try ${attempts}): ${error?.message}`);
      if (attempts < MAX_DOWNLOADS) {
        await this.messages.update(key, { attempts, retry_at: new Date(Date.now() + 5_000 * 2 ** attempts) });
        return;
      }
      await this.messages.update(key, { attempts, media_state: MediaState.FAILED, media_source: null });
    }
    await this.events.publish(message.tenant_id, 'message_updated', message.id);
  }
}
