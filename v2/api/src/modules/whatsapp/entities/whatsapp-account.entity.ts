import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Hidden, InDomains, Index, RefId } from '../../../database/entity';
import { Domain } from '../../domains/entities/domain.entity';
import { Tenant } from '../../tenants/entities/tenant.entity';

/** Whether an administrator lets the number work. */
export enum WhatsAppAccountStatus {
  ACTIVE = 'active',
  INACTIVE = 'inactive',
}

/** The link with the phone. The API only asks for `linking` and `unlinking`; the engine sets the rest. */
export enum WhatsAppConnection {
  UNLINKED = 'unlinked',
  LINKING = 'linking',
  CONNECTED = 'connected',
  RECONNECTING = 'reconnecting',
  UNLINKING = 'unlinking',
}

/** Why the last link ended or was refused. */
export type WhatsAppLinkError =
  | 'qr_expired'
  | 'logged_out'
  | 'banned'
  | 'replaced'
  | 'other_number'
  | 'number_in_use'
  | 'session_unreadable';

/** States in which the number is linked to a phone, so that messages may be sent or wait to be sent. */
export const linkedConnections = [WhatsAppConnection.CONNECTED, WhatsAppConnection.RECONNECTING];

@Entity('whatsapp_accounts')
@InDomains({ domain: 'domain_id', account: '_id' })
@Index(['tenant_id', 'phone_number'])
@Index(['connection'])
export class WhatsappAccount {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @Prop({ type: String, maxlength: 100, required: true })
  name: string; // e.g. "مبيعات أمريكا - ديترويت", "الدعم الفني الرئيسي"

  /** Read from the phone when it is linked; empty before the first link. */
  @Prop({ type: String, maxlength: 50, default: null })
  phone_number: string | null;

  /** The number that new conversations of its domain start from. */
  @Prop({ type: Boolean, default: false })
  is_default: boolean;

  @Prop({ type: String, enum: WhatsAppAccountStatus, default: WhatsAppAccountStatus.ACTIVE })
  status: WhatsAppAccountStatus;

  @Prop({ type: String, enum: WhatsAppConnection, default: WhatsAppConnection.UNLINKED })
  connection: WhatsAppConnection;

  @Prop({ type: String, default: null })
  connection_error: WhatsAppLinkError | null;

  /** The code to scan now. Whoever scans it links their phone, so only administrators receive it. */
  @Prop({ type: String, default: null })
  @Hidden()
  qr: string | null;

  @Prop({ type: Date, default: null })
  connected_at: Date | null;

  /** When the labels that the phone already had were read. New ones arrive by themselves. */
  @Prop({ type: Date, default: null })
  labels_imported_at: Date | null;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;
}
