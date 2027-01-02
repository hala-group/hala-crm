import { Prop } from '@nestjs/mongoose';
import { AudienceEntity } from '../../../common/audience/audience.entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { User } from '../../users/entities/user.entity';

/** Something that the management tells its employees. */
@Entity('announcements')
@Index(['tenant_id', 'created_at'])
export class Announcement extends AudienceEntity {
  @Prop({ type: String, maxlength: 150, required: true })
  title: string;

  @Prop({ type: String, maxlength: 4000, required: true })
  text: string;

  /** Nobody is shown it after this. Null: until it is deleted. */
  @Prop({ type: Date, default: null })
  expires_at: Date | null;

  @RefId({ nullable: true })
  created_by: string | null;

  @BelongsTo(() => User, 'created_by', { onDelete: 'SET NULL' })
  author: User | null;
}

/** An employee said that they read it, at `created_at`. */
@Entity('announcement_reads')
@Index(['announcement_id', 'user_id'], { unique: true })
export class AnnouncementRead extends TenantBaseEntity {
  @RefId()
  announcement_id: string;

  @BelongsTo(() => Announcement, 'announcement_id', { onDelete: 'CASCADE' })
  announcement: Announcement;

  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;
}
