import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, InDomains, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { User } from '../../users/entities/user.entity';

export enum NotificationCategory {
  FOLLOWUP = 'followup',
  EXPIRY = 'expiry',
  MESSAGES = 'messages',
  TASKS = 'tasks',
  SYSTEM = 'system',
}

export enum NotificationStatus {
  READ = 'read',
  UNREAD = 'unread',
}

@Entity('notifications')
@InDomains({ domain: 'domain_id', optional: true })
@Index(['tenant_id', 'user_id'])
@Index(['tenant_id', 'user_id', 'status'])
export class Notification extends TenantBaseEntity {
  /** The domain this is about, if any. Users outside it do not see this record. */
  @RefId({ nullable: true })
  domain_id: string | null;

  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;

  @Prop({ type: String, maxlength: 500, required: true })
  title: string;

  @Prop({ type: String, default: null })
  description: string;

  @Prop({ type: String, enum: NotificationCategory, default: NotificationCategory.SYSTEM })
  category: NotificationCategory;

  @Prop({ type: String, enum: NotificationStatus, default: NotificationStatus.UNREAD })
  status: NotificationStatus;

  @Prop({ type: Boolean, default: false })
  is_important: boolean;

  @Prop({ type: String, maxlength: 50, default: null })
  reference_type: string;

  @Prop({ type: String, maxlength: 36, default: null })
  reference_id: string;
}
