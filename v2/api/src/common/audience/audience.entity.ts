import { Prop } from '@nestjs/mongoose';
import { RefIds } from '../../database/entity';
import type { UserRole } from '../../modules/users/entities/user.entity';
import { TenantBaseEntity } from '../entities/tenant-base.entity';

/** A record meant for some employees. Any of the conditions is enough; without one it reaches nobody. */
export abstract class AudienceEntity extends TenantBaseEntity {
  @Prop({ type: Boolean, default: false })
  everyone: boolean;

  @RefIds()
  user_ids: string[];

  @Prop({ type: [String], default: [] })
  roles: UserRole[];

  /** Its members; administrators are in no domain. */
  @RefIds()
  domain_ids: string[];
}

export type Audience = Pick<AudienceEntity, 'everyone' | 'user_ids' | 'roles' | 'domain_ids'>;
