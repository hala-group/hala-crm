import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isOggContainer, toOggOpus } from '../../common/utils/audio-converter.util';
import { sanitizeUploadedFileName } from '../../common/utils/file-name.util';
import { fileStore } from '../../common/storage';
import { imageMime, mediaPath, servedMime, storeMedia } from '../../common/utils/media.util';
import { acrossDomains, In, InjectRepository, Repository } from '../../database';
import { ConversationOpener } from '../whatsapp/conversation-opener.service';
import { linkedConnections, WhatsappAccount, WhatsAppAccountStatus } from '../whatsapp/entities/whatsapp-account.entity';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { SendFileDto, SendMessageDto, StartConversationDto } from './dto/send-message.dto';
import { Conversation } from './entities/conversation.entity';
import {
  MediaState, Message, MessageContentType, MessageDirection, messageSnippet, MessageStatus, messageView, MessageView,
} from './entities/message.entity';
import { InboxGateway } from './inbox.gateway';

type Upload = Pick<Express.Multer.File, 'buffer' | 'mimetype' | 'originalname'>;

@Injectable()
export class InboxService {
  constructor(
    @InjectRepository(Conversation)
    private readonly conversationRepository: Repository<Conversation>,
    @InjectRepository(Message)
    private readonly messageRepository: Repository<Message>,
    @InjectRepository(WhatsappAccount)
    private readonly accountRepository: Repository<WhatsappAccount>,
    private readonly whatsappService: WhatsappService,
    private readonly opener: ConversationOpener,
    private readonly inboxGateway: InboxGateway,
  ) {}

  async findAllConversations(
    tenantId: string,
    query?: { channel_type?: string; whatsapp_account_id?: string },
  ): Promise<any[]> {
    if (!tenantId) {
      return [];
    }

    const where: any = { tenant_id: tenantId };
    if (query?.channel_type && query.channel_type !== 'all') {
      where.channel_type = query.channel_type;
    }
    if (query?.whatsapp_account_id && query.whatsapp_account_id !== 'all') {
      where.whatsapp_account_id = query.whatsapp_account_id;
    }

    const conversations = await this.conversationRepository.find({
      where,
      order: { last_message_at: 'DESC' },
      relations: {
        customer: true,
        lead: true,
        assignee: true,
      },
    });

    const convIds = conversations.map((c) => c.id);
    if (convIds.length === 0) return [];

    const lastMessages = await this.messageRepository.aggregate<{ _id: string; last: Message }>(
      { tenant_id: tenantId, conversation_id: In(convIds) },
      [
        { $sort: { conversation_id: 1, created_at: -1, _id: -1 } },
        { $group: { _id: '$conversation_id', last: { $first: '$$ROOT' } } },
      ],
    );
    const lastMessageMap = new Map(lastMessages.map((row) => [row._id, row.last]));

    return conversations.map((c) => {
      const lastMsg = lastMessageMap.get(c.id);
      return {
        ...c,
        unread_count: Number(c.unread_count || 0),
        last_message: messageSnippet(lastMsg),
        last_message_status: lastMsg ? lastMsg.status : null,
        last_message_direction: lastMsg ? lastMsg.direction : null,
      };
    });
  }

  async markConversationAsRead(tenantId: string, conversationId: string) {
    const conversation = await this.findConversation(tenantId, conversationId);
    const hadUnread = Number(conversation.unread_count || 0) > 0;
    const now = new Date();
    conversation.unread_count = 0;
    conversation.last_read_at = now;
    await this.conversationRepository.save(conversation);

    if (hadUnread) {
      this.inboxGateway.emitConversationUpdated(conversation);
    }

    return {
      success: true,
      id: conversation.id,
      unread_count: 0,
      last_read_at: now,
    };
  }

  async findConversationMessages(tenantId: string, conversationId: string): Promise<MessageView[]> {
    await this.findConversation(tenantId, conversationId);
    const messages = await this.messageRepository.find({
      where: { conversation_id: conversationId, tenant_id: tenantId },
      order: { created_at: 'ASC' },
    });
    return messages.map(messageView);
  }

  async startConversation(
    tenantId: string,
    dto: StartConversationDto,
  ): Promise<{ conversation: Conversation; message: MessageView }> {
    const cleanDigits = dto.phone_number.replace(/[^0-9]/g, '');
    const phoneWithPlus = `+${cleanDigits}`;

    const phoneNumbers = In([cleanDigits, phoneWithPlus]);
    const relations = { customer: true, lead: true } as const;
    // Without a chosen number, an earlier conversation with this customer goes on.
    let conversation = dto.whatsapp_account_id
      ? null
      : await this.conversationRepository.findOne({
          where: { tenant_id: tenantId, phone_number: phoneNumbers },
          order: { last_message_at: 'DESC' },
          relations,
        });

    if (!conversation) {
      const account = await this.whatsappService.accountToStartFrom(tenantId, dto.whatsapp_account_id);
      const key = { tenant_id: tenantId, phone_number: phoneNumbers, whatsapp_account_id: account.id };
      conversation = await this.conversationRepository.findOne({ where: key, relations });
      if (!conversation && (await acrossDomains(() => this.conversationRepository.count({ where: key }))))
        throw new ConflictException('محادثة هذا العميل على هذا الرقم تتبع مجالاً لا يمكنك الوصول إليه');
      conversation ??= await this.opener.open(account, phoneWithPlus, dto.contact_name);
    }

    const { content, client_message_id } = dto;
    return { conversation, message: await this.sendMessage(tenantId, conversation.id, { content, client_message_id }) };
  }

  /** Queues a text. The engine sends it and reports how that went. */
  async sendMessage(tenantId: string, conversationId: string, dto: SendMessageDto): Promise<MessageView> {
    const conversation = await this.findConversation(tenantId, conversationId);
    await this.assertLinked(conversation);
    return this.enqueue(conversation, dto.client_message_id, { content: dto.content });
  }

  async sendFile(tenantId: string, conversationId: string, file: Upload, dto: SendFileDto): Promise<MessageView> {
    const conversation = await this.findConversation(tenantId, conversationId);
    await this.assertLinked(conversation);
    const media_name = sanitizeUploadedFileName(file.originalname).slice(-255);
    const { media_file, media_mime, content_type } = await this.prepareFile(file, media_name);
    // Sound has no text of its own on WhatsApp.
    const content = content_type === MessageContentType.AUDIO ? '' : (dto.caption ?? '').trim();
    return this.enqueue(conversation, dto.client_message_id, {
      content, content_type, media_file, media_mime, media_name, media_state: MediaState.READY,
    });
  }

  async findMedia(tenantId: string, messageId: string): Promise<{ file: string; mime: string }> {
    const message = await this.messageRepository.findOne({ where: { id: messageId, tenant_id: tenantId } });
    // Messages carry no domain, so access to the conversation decides.
    const isAllowed = message && (await this.conversationRepository.count({
      where: { id: message.conversation_id, tenant_id: tenantId },
    }));
    if (!isAllowed || !message.media_file) throw new NotFoundException('الملف المطلوب غير موجود');
    return { file: mediaPath(message.media_file), mime: servedMime(message.media_mime) };
  }

  private async findConversation(tenantId: string, id: string): Promise<Conversation> {
    const conversation = await this.conversationRepository.findOne({ where: { id, tenant_id: tenantId } });
    if (!conversation) throw new NotFoundException(`Conversation ${id} not found`);
    return conversation;
  }

  /** The reply leaves from the number that the customer wrote to, which may have moved to another domain since. */
  private async assertLinked({ tenant_id, whatsapp_account_id: id }: Conversation): Promise<void> {
    const linked = await acrossDomains(() => this.accountRepository.count({
      where: { id, tenant_id, status: WhatsAppAccountStatus.ACTIVE, connection: In(linkedConnections) },
    }));
    if (!linked) throw new ConflictException('رقم واتساب الخاص بهذه المحادثة متوقف أو غير مرتبط بهاتف');
  }

  /** WhatsApp shows only these kinds of files as an image or a voice note; others go as documents. */
  private async prepareFile({ buffer, mimetype }: Upload, name: string) {
    const image = imageMime(buffer);
    if (image) return { media_file: await storeMedia(buffer, image), media_mime: image, content_type: MessageContentType.IMAGE };
    const isAudio = mimetype.startsWith('audio/') || /\.(ogg|opus|wav|mp3|m4a|aac)$/i.test(name);
    if (isAudio) {
      const bytes = await toOggOpus(buffer);
      const media_mime = isOggContainer(bytes) ? 'audio/ogg' : mimetype;
      return { media_file: await storeMedia(bytes, media_mime, name), media_mime, content_type: MessageContentType.AUDIO };
    }
    const content_type = mimetype === 'video/mp4' ? MessageContentType.VIDEO : MessageContentType.DOCUMENT;
    return { media_file: await storeMedia(buffer, mimetype, name), media_mime: mimetype.slice(0, 150), content_type };
  }

  private async enqueue(conversation: Conversation, clientId: string | undefined, content: Partial<Message>): Promise<MessageView> {
    const { tenant_id, whatsapp_account_id } = conversation;
    // The same request twice gives the same ID, and so one message.
    const digest = createHash('sha256').update(`${conversation.id}:${clientId ?? randomUUID()}`).digest('hex');
    const key = { tenant_id, whatsapp_account_id, whatsapp_message_id: `3EB0${digest.slice(0, 18).toUpperCase()}` };
    let message: Message;
    try {
      message = await this.messageRepository.save(this.messageRepository.create({
        ...key,
        conversation_id: conversation.id,
        direction: MessageDirection.OUTBOUND,
        status: MessageStatus.PENDING,
        ...content,
      }));
    } catch (error: any) {
      const earlier = error?.code === 11000 ? await this.messageRepository.findOne({ where: key }) : null;
      if (!earlier) throw error;
      if (content.media_file) await fileStore().remove(mediaPath(content.media_file)).catch(() => undefined);
      return messageView(earlier);
    }

    conversation.last_message_at = message.created_at;
    conversation.unread_count = 0;
    conversation.last_read_at = new Date();
    await this.conversationRepository.save(conversation);

    this.inboxGateway.emitNewMessage(conversation, message);
    this.inboxGateway.emitConversationUpdated({
      ...conversation,
      last_message: messageSnippet(message),
      last_message_status: message.status,
      last_message_direction: message.direction,
    } as any);
    return messageView(message);
  }
}
