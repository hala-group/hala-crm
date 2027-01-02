import { Prop, type PropOptions } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import { BelongsTo, Entity, Hidden, InDomains, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';

/** Why the last look into a mailbox failed. */
export type MailboxError = 'login' | 'connection' | 'password_unreadable';

/** A mailbox that the engine reads and sends replies from. */
@Entity('email_mailboxes')
@InDomains({ domain: 'domain_id' })
export class EmailMailbox extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @Prop({ type: String, required: true })
  imap_host: string;

  @Prop({ type: Number, required: true })
  imap_port: number;

  @Prop({ type: String, required: true })
  smtp_host: string;

  @Prop({ type: Number, required: true })
  smtp_port: number;

  @Prop({ type: String, required: true })
  username: string;

  /** Encrypted. Never leaves the server. */
  @Prop({ type: String, required: true })
  @Hidden()
  password: string;

  @Prop({ type: String, default: null })
  from_name: string | null;

  @Prop({ type: String, required: true })
  from_address: string;

  @Prop({ type: Boolean, default: true })
  is_active: boolean;

  /** The employees who use it, besides administrators. Null: everyone in its domain. */
  @Prop({ type: [SchemaTypes.ObjectId], default: null } as PropOptions)
  user_ids: string[] | null;

  @Prop({ type: String, default: null })
  error: MailboxError | null;

  @Prop({ type: Date, default: null })
  synced_at: Date | null;

  /** Grows with every change of the settings, so that work begun with the old ones is not recorded. */
  @Prop({ type: Number, default: 0 })
  revision: number;

  /** E-mail from before this moment is not taken over. */
  @Prop({ type: Date, default: null })
  activated_at: Date | null;

  /** IDs of messages count only together with this value of the server. */
  @Prop({ type: String, default: null })
  uid_validity: string | null;

  @Prop({ type: Number, default: 0 })
  last_uid: number;

  @Prop({ type: String, default: null })
  lease_owner: string | null;

  @Prop({ type: Date, default: null })
  lease_until: Date | null;
}

export type EmailDirection = 'in' | 'out';

export type EmailStatus =
  | 'received'
  | 'queued'
  | 'sending'
  | 'sent'
  /** The connection ended before the server answered. Sending again could deliver the reply twice. */
  | 'unknown'
  | 'failed';

export interface EmailAttachment {
  name: string;
  mime: string;
  size: number;
  /** Name in the file store. */
  file: string;
}

/** An e-mail that arrived, or a reply to one. */
@Entity('email_messages')
@InDomains({ domain: 'domain_id' })
@Index(['mailbox_id', 'key'], { unique: true })
@Index(['tenant_id', 'direction', 'sent_at'])
@Index(['customer_id', 'sent_at'])
@Index(['status'])
export class EmailMessage extends TenantBaseEntity {
  /** The domain that the mailbox belonged to at the time. */
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @RefId()
  mailbox_id: string;

  @BelongsTo(() => EmailMailbox, 'mailbox_id')
  mailbox: EmailMailbox;

  /** Tells a message that is already here: a hash of its content, or the ID that the browser gave a reply. */
  @Prop({ type: String, required: true })
  key: string;

  @Prop({ type: String, enum: ['in', 'out'], required: true })
  direction: EmailDirection;

  /** Null while a received e-mail waits for someone to say whose it is. */
  @RefId({ nullable: true })
  customer_id: string | null;

  @BelongsTo(() => Customer, 'customer_id', { onDelete: 'SET NULL' })
  customer: Customer | null;

  @Prop({ type: String, default: '' })
  from_address: string;

  @Prop({ type: String, default: null })
  from_name: string | null;

  @Prop({ type: [String], default: [] })
  to_addresses: string[];

  @Prop({ type: String, default: '' })
  subject: string;

  @Prop({ type: String, default: '' })
  text: string;

  /** When the server received it, or when the reply was written. */
  @Prop({ type: Date, required: true })
  sent_at: Date;

  @Prop({ type: String, required: true })
  status: EmailStatus;

  /** Why a reply failed, or what else went wrong with it. */
  @Prop({ type: String, default: null })
  error: string | null;

  /** The ID that mail programs use to connect answers. */
  @Prop({ type: String, default: null })
  message_id: string | null;

  /** The original as it arrived. Null when it was too large to take over. */
  @Prop({ type: String, default: null })
  source_file: string | null;

  @Prop({ type: SchemaTypes.Mixed, default: () => [] })
  attachments: EmailAttachment[];

  /** The e-mail that this one answers. */
  @RefId({ nullable: true })
  reply_to_id: string | null;

  @RefId({ nullable: true })
  sent_by: string | null;

  @BelongsTo(() => User, 'sent_by', { onDelete: 'SET NULL' })
  sender: User | null;

  /** When the engine began to send it. */
  @Prop({ type: Date, default: null })
  sending_at: Date | null;

  @Prop({ type: Date, default: null })
  retry_at: Date | null;
}
