import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { WhatsappAccount } from './whatsapp-account.entity';

/** Records that belong to one number and go with it. */
abstract class AccountRecord {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId()
  whatsapp_account_id: string;

  @BelongsTo(() => WhatsappAccount, 'whatsapp_account_id', { onDelete: 'CASCADE' })
  whatsapp_account: WhatsappAccount;
}

/** Which engine holds a number. The token grows with each new holder, so an earlier one is recognised. */
@Entity('whatsapp_leases')
@Index(['whatsapp_account_id'], { unique: true })
export class WhatsappLease extends AccountRecord {
  @Prop({ type: String, required: true })
  worker_id: string;

  @Prop({ type: Number, required: true })
  fencing_token: number;

  @Prop({ type: Date, required: true })
  expires_at: Date;
}

/** One encrypted key of a linked session. */
@Entity('whatsapp_auth_keys')
@Index(['whatsapp_account_id', 'key'], { unique: true })
export class WhatsappAuthKey extends AccountRecord {
  @Prop({ type: String, required: true })
  key: string;

  @Prop({ type: String, required: true })
  value: string;
}

/** A label or list of the WhatsApp app on the phone. It is only read, never changed from here. */
@Entity('whatsapp_labels')
@Index(['whatsapp_account_id', 'label_id'], { unique: true })
export class WhatsappLabel extends AccountRecord {
  /** The ID that WhatsApp uses. */
  @Prop({ type: String, required: true })
  label_id: string;

  @Prop({ type: String, default: null })
  name: string | null;

  /** One of the 20 colors of WhatsApp, from 0. */
  @Prop({ type: Number, default: 0 })
  color: number;

  @Prop({ type: Number, default: null })
  position: number | null;

  /** Lists that the app fills by itself, such as unread chats, and those turned off. */
  @Prop({ type: Boolean, default: false })
  hidden: boolean;

  /** Kept, because chats of a deleted label may still be reported after it. */
  @Prop({ type: Boolean, default: false })
  deleted: boolean;
}

/** A chat that has a label. A person known by number and by hidden identity has one record for each. */
@Entity('whatsapp_label_chats')
@Index(['whatsapp_account_id', 'label_id', 'address'], { unique: true })
@Index(['whatsapp_account_id', 'address'])
export class WhatsappLabelChat extends AccountRecord {
  @Prop({ type: String, required: true })
  label_id: string;

  /** Written like the `phone_number` of a conversation. */
  @Prop({ type: String, required: true })
  address: string;
}

export type WhatsappEventType = 'message' | 'message_updated' | 'message_status' | 'account' | 'labels';

/** Something the engine stored that open pages should show. The API passes it on. */
@Entity('whatsapp_events')
@Index(['created_at'])
export class WhatsappEvent {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @Prop({ type: String, required: true })
  type: WhatsappEventType;

  /** The message or the number that changed, or the number whose labels did. */
  @RefId()
  record_id: string;

  @Prop({ type: Date })
  created_at: Date;
}

/** Shows that an engine is running. */
@Entity('whatsapp_engines')
@Index(['worker_id'], { unique: true })
export class WhatsappEngineHeartbeat {
  id: string;

  @Prop({ type: String, required: true })
  worker_id: string;

  @Prop({ type: Date, required: true })
  seen_at: Date;
}
