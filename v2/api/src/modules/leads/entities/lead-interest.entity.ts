import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Service } from '../../domains/entities/service.entity';
import { User } from '../../users/entities/user.entity';
import { Lead } from './lead.entity';

export enum InterestStatus {
  INTERESTED = 'interested',
  NOT_INTERESTED = 'not_interested',
  /** In an order of the lead that is not cancelled. Set by orders only. */
  ORDERED = 'ordered',
}

/** A service that was discussed with a lead. The service is of the same domain as the lead. */
@Entity('lead_interests')
@Index(['tenant_id', 'lead_id', 'service_id'], { unique: true })
@Index(['tenant_id', 'service_id'])
export class LeadInterest extends TenantBaseEntity {
  @RefId()
  lead_id: string;

  @BelongsTo(() => Lead, 'lead_id', { onDelete: 'CASCADE' })
  lead: Lead;

  @RefId()
  service_id: string;

  @BelongsTo(() => Service, 'service_id')
  service: Service;

  @Prop({ type: String, enum: InterestStatus, default: InterestStatus.INTERESTED })
  status: InterestStatus;

  @RefId({ nullable: true })
  added_by: string | null;

  @BelongsTo(() => User, 'added_by', { onDelete: 'SET NULL' })
  addedBy: User | null;
}
