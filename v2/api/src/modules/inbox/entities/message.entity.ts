import { Prop } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { User } from '../../users/entities/user.entity';
import { WhatsappAccount } from '../../whatsapp/entities/whatsapp-account.entity';
import { Conversation } from './conversation.entity';

export enum MessageDirection {
  INBOUND = 'inbound', // From Customer
  OUTBOUND = 'outbound', // To Customer
}

export enum MessageContentType {
  TEXT = 'text',
  IMAGE = 'image',
  VIDEO = 'video',
  AUDIO = 'audio',
  DOCUMENT = 'document',
}

export enum MessageStatus {
  /** Waits for the engine to send it. */
  PENDING = 'pending',
  /** WhatsApp has accepted it. */
  SENT = 'sent',
  DELIVERED = 'delivered',
  READ = 'read',
  FAILED = 'failed',
}

/** Whether the file of a received message is here yet. */
export enum MediaState {
  PENDING = 'pending',
  READY = 'ready',
  FAILED = 'failed',
}

@Entity('messages')
@Index(['conversation_id', 'created_at'])
// Neither a repeated delivery nor a repeated request can store a message twice.
@Index(['tenant_id', 'whatsapp_account_id', 'whatsapp_message_id'], { unique: true })
@Index(['whatsapp_account_id', 'status', 'created_at'])
@Index(['whatsapp_account_id', 'media_state'])
export class Message {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId()
  conversation_id: string;

  @BelongsTo(() => Conversation, 'conversation_id', { onDelete: 'CASCADE' })
  conversation: Conversation;

  @RefId()
  whatsapp_account_id: string;

  @BelongsTo(() => WhatsappAccount, 'whatsapp_account_id', { onDelete: 'CASCADE' })
  whatsapp_account: WhatsappAccount;

  @Prop({ type: String, enum: MessageDirection, required: true })
  direction: MessageDirection;

  @Prop({ type: String, enum: MessageContentType, default: MessageContentType.TEXT })
  content_type: MessageContentType;

  /** The employee who sent it from here. Empty for messages of customers and those written on the phone. */
  @RefId({ nullable: true })
  sent_by: string | null;

  @BelongsTo(() => User, 'sent_by', { onDelete: 'SET NULL' })
  sender: User | null;

  /** The name at the time of sending, which stays when the employee is deleted. */
  @Prop({ type: String, maxlength: 255, default: null })
  sent_by_name: string | null;

  /** The text, or the caption of a file. */
  @Prop({ type: String, default: '' })
  content: string;

  @Prop({ type: String, enum: MessageStatus, required: true })
  status: MessageStatus;

  /** Chosen before sending, so that sending again after a failure is still the same message. */
  @Prop({ type: String, maxlength: 100, required: true })
  whatsapp_message_id: string;

  /** Why it could not be sent, in words for the user. */
  @Prop({ type: String, default: null })
  error: string | null;

  /** Name of the stored file in the `media` uploads folder. */
  @Prop({ type: String, default: null })
  media_file: string | null;

  @Prop({ type: String, maxlength: 255, default: null })
  media_name: string | null;

  @Prop({ type: String, maxlength: 150, default: null })
  media_mime: string | null;

  @Prop({ type: String, enum: [...Object.values(MediaState), null], default: null })
  media_state: MediaState | null;

  /** What the engine needs to fetch the file from WhatsApp. Cleared once it is here. */
  @Prop({ type: SchemaTypes.Mixed, default: null })
  media_source: unknown;

  /** The sent message as WhatsApp knows it, for a phone that could not read it and asks again. */
  @Prop({ type: String, default: null })
  sent_payload: string | null;

  /** Tries of sending it, or of fetching its file. */
  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Date, default: null })
  retry_at: Date | null;

  @Prop({ type: Date })
  created_at: Date;
}

/** What users may see of a message. The rest is for the engine, and includes keys of files. */
export function messageView(message: Message) {
  const { media_file, media_source, sent_payload, attempts, retry_at, ...view } = message;
  return view;
}
export type MessageView = ReturnType<typeof messageView>;

export function messageSnippet(message?: Pick<Message, 'content' | 'content_type'> | null): string {
  if (!message) return '';
  const { IMAGE, VIDEO, AUDIO, DOCUMENT } = MessageContentType;
  const names: Partial<Record<MessageContentType, string>> = {
    [IMAGE]: 'صورة', [VIDEO]: 'فيديو', [AUDIO]: 'تسجيل صوتي', [DOCUMENT]: 'مستند',
  };
  return names[message.content_type] ?? message.content ?? '';
}
