import { Prop } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import { TenantBaseEntity } from '../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, Index, RefId } from '../../database/entity';
import { DriveConnection } from '../drive/entities/drive.entities';

/** What a contact was last given, to tell which values at Google are from the CRM. */
export interface SentContact {
  name: string;
  phone: string;
  emails: string[];
  /** Labels at Google. */
  groups: string[];
}

/** The contact at Google that stands for a customer. */
@Entity('google_contacts')
@Index(['connection_id', 'customer_id'], { unique: true })
export class GoogleContact extends TenantBaseEntity {
  @RefId()
  connection_id: string;

  @BelongsTo(() => DriveConnection, 'connection_id', { onDelete: 'CASCADE' })
  connection: DriveConnection;

  /** Not a relation: when the customer is deleted, this still tells which contact has to go. */
  @RefId()
  customer_id: string;

  /** Null when Google refused the contact. */
  @Prop({ type: String, default: null })
  resource_name: string | null;

  /** False for a contact that the account had before. Its name is left alone and it is never deleted. */
  @Prop({ type: Boolean, default: true })
  is_own: boolean;

  /** Someone deleted it at Google, where it stays deleted. */
  @Prop({ type: Boolean, default: false })
  is_gone: boolean;

  /** Null while the contact is known but was not given anything yet. */
  @Prop({ type: SchemaTypes.Mixed, default: null })
  sent: SentContact | null;
}

/** The label at Google for the customers of a domain. */
@Entity('google_contact_labels')
@Index(['connection_id', 'domain_id'], { unique: true })
export class GoogleContactLabel extends TenantBaseEntity {
  @RefId()
  connection_id: string;

  @BelongsTo(() => DriveConnection, 'connection_id', { onDelete: 'CASCADE' })
  connection: DriveConnection;

  @RefId()
  domain_id: string;

  @Prop({ type: String, required: true })
  resource_name: string;
}
