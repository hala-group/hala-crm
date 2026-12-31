import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { User } from '../../users/entities/user.entity';

@Entity('device_tokens')
@Index(['tenant_id', 'user_id'])
export class DeviceToken extends TenantBaseEntity {
  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;

  @Prop({ type: String, maxlength: 500, required: true })
  token: string;

  @Prop({ type: String, maxlength: 20, default: 'android' })
  platform: string;

  @Prop({ type: Boolean, default: true })
  is_active: boolean;
}
