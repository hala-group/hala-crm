import { Prop } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import { BelongsTo, Entity, InDomains, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { User } from '../../users/entities/user.entity';

export enum AuditLogAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
  LOGIN = 'LOGIN',
  FAILED_LOGIN = 'FAILED_LOGIN',
  LOGOUT = 'LOGOUT',
  STAGE_CHANGE = 'STAGE_CHANGE',
  ASSIGN = 'ASSIGN',
  STATUS_CHANGE = 'STATUS_CHANGE',
  EMAIL_SENT = 'EMAIL_SENT',
  DEVICE_AUTH = 'DEVICE_AUTH',
  EXPORT = 'EXPORT',
  VIEW = 'VIEW',
}

@Entity('audit_logs')
@InDomains({ domain: 'domain_id', optional: true })
@Index(['tenant_id', 'created_at'])
@Index(['tenant_id', 'module'])
@Index(['tenant_id', 'action'])
@Index(['tenant_id', 'user_id'])
@Index(['tenant_id', 'entity_type', 'entity_id'])
export class AuditLog extends TenantBaseEntity {
  /** The domain this is about, if any. Users outside it do not see this record. */
  @RefId({ nullable: true })
  domain_id: string | null;

  @RefId({ nullable: true })
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'SET NULL' })
  user: User;

  @Prop({ type: String, maxlength: 50, default: 'general' })
  module: string;

  @Prop({ type: String, maxlength: 50, required: true })
  action: AuditLogAction | string;

  @Prop({ type: String, maxlength: 100, required: true })
  entity_type: string;

  @Prop({ type: String, maxlength: 36, default: null })
  entity_id: string;

  @Prop({ type: String, maxlength: 255, default: null })
  entity_name: string;

  @Prop({ type: String, default: null })
  description: string;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  old_values: any;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  new_values: any;

  @Prop({ type: String, maxlength: 50, default: null })
  ip_address: string;

  @Prop({ type: String, maxlength: 255, default: null })
  user_agent: string;
}
