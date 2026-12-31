import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { User } from '../../users/entities/user.entity';

export enum UserDeviceStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  REVOKED = 'revoked',
}

@Entity('user_devices')
@Index(['tenant_id', 'user_id', 'device_id'], { unique: true })
@Index(['tenant_id', 'status'])
export class UserDevice extends TenantBaseEntity {
  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;

  @Prop({ type: String, maxlength: 100, required: true })
  device_id: string;

  @Prop({ type: String, maxlength: 255, required: true })
  device_name: string;

  @Prop({ type: String, maxlength: 100, default: null })
  browser: string;

  @Prop({ type: String, maxlength: 100, default: null })
  os: string;

  @Prop({ type: String, maxlength: 100, default: null })
  ip_address: string;

  @Prop({ type: String, enum: UserDeviceStatus, default: UserDeviceStatus.PENDING })
  status: UserDeviceStatus;

  @Prop({ type: Boolean, default: false })
  is_company_device: boolean;

  @RefId({ nullable: true })
  approved_by: string;

  @BelongsTo(() => User, 'approved_by', { onDelete: 'SET NULL' })
  approvedByUser: User;

  @Prop({ type: Date, default: null })
  approved_at: Date;

  @Prop({ type: Date, default: null })
  last_used_at: Date;
}
