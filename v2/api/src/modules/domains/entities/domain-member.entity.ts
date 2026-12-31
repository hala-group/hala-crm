import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, Index, RefId, RefIds } from '../../../database/entity';
import { User } from '../../users/entities/user.entity';
import { Domain } from './domain.entity';

/** Lets a user work in a domain. Administrators work in all of them without this. */
@Entity('domain_members')
@Index(['domain_id', 'user_id'], { unique: true })
export class DomainMember extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id', { onDelete: 'CASCADE' })
  domain: Domain;

  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;

  /** All WhatsApp numbers of the domain, including those added later. */
  @Prop({ type: Boolean, default: false })
  all_accounts: boolean;

  @RefIds()
  account_ids: string[];
}
