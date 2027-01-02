import { Prop } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type { GoogleProblem } from '../../../common/google/google-client';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, Hidden, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import type { UserRole } from '../../users/entities/user.entity';

/** The one Google account whose Drive the company uses. */
@Entity('drive_connections')
@Index(['tenant_id'], { unique: true })
export class DriveConnection {
  id: string;

  /** Not from `TenantBaseEntity`, whose index would stand in the way of the unique one. */
  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;

  @Prop({ type: String, required: true })
  google_email: string;

  /** Encrypted. Never leaves the server. */
  @Prop({ type: String, required: true })
  @Hidden()
  refresh_token: string;

  /** The ID of the Drive itself, in which everything of the account is. */
  @Prop({ type: String, default: null })
  root_id: string | null;

  /** Up to where the changes have been read. Null before the first listing. */
  @Prop({ type: String, default: null })
  change_token: string | null;

  /** Set while everything is being listed: which listing this is, and how far it got. */
  @Prop({ type: Number, default: 0 })
  listing: number;

  @Prop({ type: Boolean, default: false })
  is_listed: boolean;

  @Prop({ type: String, default: null })
  listing_token: string | null;

  @Prop({ type: String, default: null })
  problem: GoogleProblem | null;

  @Prop({ type: Date, default: null })
  synced_at: Date | null;

  /** Whether the account also allowed that customers are put into its contacts; see `ContactSyncService`. */
  @Prop({ type: Boolean, default: false })
  has_contacts: boolean;

  @Prop({ type: String, default: null })
  contacts_problem: GoogleProblem | null;

  /** When all customers were last there. */
  @Prop({ type: Date, default: null })
  contacts_synced_at: Date | null;

  /** False before the contacts at Google were read, and while it is not known whether new ones arrived there. */
  @Prop({ type: Boolean, default: false })
  contacts_are_known: boolean;

  @Prop({ type: String, default: null })
  contacts_lease_owner: string | null;

  @Prop({ type: Date, default: null })
  contacts_lease_until: Date | null;

  @Prop({ type: String, default: null })
  lease_owner: string | null;

  @Prop({ type: Date, default: null })
  lease_until: Date | null;
}

/** What the CRM knows of a file or folder. The file itself is only at Google. */
@Entity('drive_items')
@Index(['connection_id', 'drive_id'], { unique: true })
@Index(['tenant_id', 'parent_id'])
@Index(['tenant_id', 'is_folder'])
export class DriveItem extends TenantBaseEntity {
  @RefId()
  connection_id: string;

  @BelongsTo(() => DriveConnection, 'connection_id', { onDelete: 'CASCADE' })
  connection: DriveConnection;

  /** The ID at Google. */
  @Prop({ type: String, required: true })
  drive_id: string;

  /** The ID of the folder at Google. Null for the Drive itself and for what others shared with the account. */
  @Prop({ type: String, default: null })
  parent_id: string | null;

  @Prop({ type: String, default: '' })
  name: string;

  @Prop({ type: String, default: '' })
  mime_type: string;

  @Prop({ type: Boolean, default: false })
  is_folder: boolean;

  /** Null for folders and for documents of Google, which have no size. */
  @Prop({ type: Number, default: null })
  size: number | null;

  @Prop({ type: Date, default: null })
  modified_at: Date | null;

  @Prop({ type: String, default: null })
  web_link: string | null;

  /** What Google lets the connected account do. */
  @Prop({ type: Boolean, default: false })
  can_edit: boolean;

  @Prop({ type: Boolean, default: false })
  can_add: boolean;

  @Prop({ type: Boolean, default: false })
  can_trash: boolean;

  /** The last full listing that it was in. */
  @Prop({ type: Number, default: 0 })
  listing: number;
}

export type DriveLevel = 'view' | 'edit' | 'manage';

/** Who may do what in a folder: one employee, or everyone with a role. */
export interface DriveGrant {
  user_id?: string;
  role?: UserRole;
  level: DriveLevel;
}

/** The access of a folder that does not simply take that of the folder above. */
@Entity('drive_access')
@Index(['tenant_id', 'drive_id'], { unique: true })
export class DriveAccess extends TenantBaseEntity {
  @Prop({ type: String, required: true })
  drive_id: string;

  /** Empty: only administrators. */
  @Prop({ type: SchemaTypes.Mixed, default: () => [] })
  grants: DriveGrant[];
}
