import { Prop } from '@nestjs/mongoose';
import { AudienceEntity } from '../../../common/audience/audience.entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, Hidden, Index, RefId } from '../../../database/entity';
import { User } from '../../users/entities/user.entity';

/** A sign-in of any service that the company gives to its employees. Administrators see all of them. */
@Entity('shared_passwords')
export class SharedPassword extends AudienceEntity {
  @Prop({ type: String, maxlength: 150, required: true })
  name: string;

  @Prop({ type: String, maxlength: 500, default: null })
  url: string | null;

  @Prop({ type: String, maxlength: 300, default: null })
  username: string | null;

  /** Encrypted. */
  @Prop({ type: String, required: true })
  @Hidden()
  password: string;

  /** Encrypted, as people write codes and answers here. */
  @Prop({ type: String, default: null })
  @Hidden()
  notes: string | null;

  /** When the password last became another one. */
  @Prop({ type: Date, required: true })
  changed_at: Date;
}

/** An employee saw the password, last at `viewed_at`. */
@Entity('password_views')
@Index(['tenant_id', 'password_id'])
export class PasswordView extends TenantBaseEntity {
  @RefId()
  password_id: string;

  @BelongsTo(() => SharedPassword, 'password_id', { onDelete: 'CASCADE' })
  shared_password: SharedPassword;

  /** Empty once the user was deleted, who still knows the password. */
  @RefId({ nullable: true })
  user_id: string | null;

  @BelongsTo(() => User, 'user_id', { onDelete: 'SET NULL' })
  user: User | null;

  @Prop({ type: String, maxlength: 255, required: true })
  user_name: string;

  @Prop({ type: Date, required: true })
  viewed_at: Date;
}
