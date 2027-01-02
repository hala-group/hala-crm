import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, HasMany, InDomains, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Lead } from '../../leads/entities/lead.entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';
import { WhatsappAccount } from '../../whatsapp/entities/whatsapp-account.entity';
import { Message } from './message.entity';

export enum ConversationStatus {
  OPEN = 'open',
  CLOSED = 'closed',
  SNOOZED = 'snoozed',
}

export enum ConversationChannelType {
  WHATSAPP = 'whatsapp',
}

/** The talk of one customer with one number. When the number moves to another domain, it stays unless an administrator moves it too. */
@Entity('conversations')
@InDomains({ domain: 'domain_id', account: 'whatsapp_account_id' })
@Index(['tenant_id', 'whatsapp_account_id', 'phone_number'], { unique: true })
@Index(['tenant_id', 'domain_id', 'last_message_at'])
export class Conversation {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @Prop({ type: String, maxlength: 50, required: true })
  phone_number: string;

  @RefId({ nullable: true })
  customer_id: string;

  @BelongsTo(() => Customer, 'customer_id', { onDelete: 'SET NULL' })
  customer: Customer;

  @RefId({ nullable: true })
  lead_id: string;

  @BelongsTo(() => Lead, 'lead_id', { onDelete: 'SET NULL' })
  lead: Lead;

  @Prop({ type: String, enum: ConversationStatus, default: ConversationStatus.OPEN })
  status: ConversationStatus;

  @Prop({ type: String, maxlength: 30, default: ConversationChannelType.WHATSAPP })
  channel_type: ConversationChannelType | string;

  @RefId()
  whatsapp_account_id: string;

  @BelongsTo(() => WhatsappAccount, 'whatsapp_account_id')
  whatsapp_account: WhatsappAccount;

  @RefId({ nullable: true })
  assigned_to: string;

  @BelongsTo(() => User, 'assigned_to', { onDelete: 'SET NULL' })
  assignee: User;

  @Prop({ type: Date, default: null })
  last_message_at: Date;

  @Prop({ type: Number, default: 0 })
  unread_count: number;

  @Prop({ type: Date, default: null })
  last_read_at: Date | null;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;

  @HasMany(() => Message, 'conversation_id')
  messages: Message[];
}
