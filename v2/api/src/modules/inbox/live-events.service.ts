import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository, Repository, runAsTenant } from '../../database';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { WhatsappEvent } from '../whatsapp/entities/whatsapp-engine.entities';
import { Conversation } from './entities/conversation.entity';
import { Message, messageSnippet } from './entities/message.entity';
import { InboxGateway } from './inbox.gateway';

const RETRY_MS = 1_000;

/** Passes on what the WhatsApp engine reports, which runs as a program of its own, to open pages. */
@Injectable()
export class LiveEventsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LiveEventsService.name);
  private stream?: ReturnType<Repository<WhatsappEvent>['model']['watch']>;
  /** Where to go on after a broken connection. */
  private position: unknown;
  private retry?: NodeJS.Timeout;
  private queue = Promise.resolve();
  private stopped = false;

  constructor(
    @InjectRepository(WhatsappEvent)
    private readonly events: Repository<WhatsappEvent>,
    @InjectRepository(Message)
    private readonly messages: Repository<Message>,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    @InjectRepository(WhatsappAccount)
    private readonly accounts: Repository<WhatsappAccount>,
    private readonly gateway: InboxGateway,
  ) {}

  onApplicationBootstrap(): void {
    this.follow();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retry);
    await this.stream?.close().catch(() => undefined);
    await this.queue;
  }

  private follow(): void {
    const stream = this.events.model.watch(
      [{ $match: { operationType: 'insert' } }],
      this.position ? { resumeAfter: this.position } : {},
    );
    this.stream = stream;
    stream.on('change', (change: any) => {
      this.position = change._id;
      const { tenant_id, type, record_id } = change.fullDocument;
      this.queue = this.queue
        .then(() => runAsTenant(String(tenant_id), () => this.show(type, String(record_id), String(tenant_id))))
        .catch((error) => this.logger.warn(`Event not shown: ${error?.message}`));
    });
    const restart = (error?: any) => {
      if (this.stopped || this.stream !== stream) return;
      this.stream = undefined;
      // The place in the history may be gone. Pages load the current state when they reconnect.
      if (error?.code) this.position = undefined;
      void stream.close().catch(() => undefined);
      this.retry = setTimeout(() => this.follow(), RETRY_MS);
    };
    stream.on('error', restart);
    stream.on('close', () => restart());
  }

  private async show(type: WhatsappEvent['type'], id: string, tenant_id: string): Promise<void> {
    if (type === 'account' || type === 'labels') {
      const account = await this.accounts.findOne({ where: { id, tenant_id } });
      if (account && type === 'account') this.gateway.emitAccountUpdated(account);
      else if (account) this.gateway.emitLabelsUpdated(account);
      return;
    }
    const message = await this.messages.findOne({ where: { id, tenant_id } });
    const conversation = message && (await this.conversations.findOne({ where: { id: message.conversation_id, tenant_id } }));
    if (!conversation) return;
    if (type === 'message_updated') this.gateway.emitMessageUpdated(conversation, message);
    else if (type === 'message_status')
      this.gateway.emitMessageStatusUpdated(conversation, {
        messageId: message.id,
        whatsappMessageId: message.whatsapp_message_id,
        status: message.status,
        conversationId: message.conversation_id,
        error: message.error ?? undefined,
      });
    else {
      this.gateway.emitNewMessage(conversation, message);
      this.gateway.emitConversationUpdated({
        ...conversation,
        last_message: messageSnippet(message),
        last_message_status: message.status,
        last_message_direction: message.direction,
      } as Conversation);
    }
  }
}
