import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, InDomains, Index, RefId } from '../../../database/entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';

/** A list of numbers that is given to employees in batches. */
@Entity('lead_distributions')
@InDomains({ domain: 'domain_id' })
@Index(['tenant_id', 'domain_id', 'created_at'])
@Index(['tenant_id', 'created_by'])
export class LeadDistribution extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @Prop({ type: String, maxlength: 150, required: true })
  name: string;

  /** How many numbers an employee sees at once. */
  @Prop({ type: Number, required: true })
  batch_size: number;

  @RefId({ nullable: true })
  created_by: string | null;

  @BelongsTo(() => User, 'created_by', { onDelete: 'SET NULL' })
  createdBy: User | null;
}
