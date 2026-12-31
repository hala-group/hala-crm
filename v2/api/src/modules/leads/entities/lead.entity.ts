import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Decimal, Entity, HasMany, InDomains, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';
import { LeadInterest } from './lead-interest.entity';
import { LeadNote } from './lead-note.entity';

export enum LeadStage {
  NEW = 'new',
  INTERESTED = 'interested',
  NEGOTIATION = 'negotiation',
  CONVERTED = 'converted',
  CLOSED = 'closed',
}

export enum LeadPriority {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  URGENT = 'urgent',
}

@Entity('leads')
@InDomains({ domain: 'domain_id' })
@Index(['tenant_id', 'domain_id', 'stage'])
@Index(['tenant_id', 'stage'])
@Index(['tenant_id', 'assigned_to'])
@Index(['tenant_id', 'customer_id'])
export class Lead extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @RefId()
  customer_id: string;

  @BelongsTo(() => Customer, 'customer_id', { onDelete: 'CASCADE', eager: true })
  customer: Customer;

  @RefId({ nullable: true })
  assigned_to: string | null;

  @BelongsTo(() => User, 'assigned_to', { onDelete: 'SET NULL', eager: true })
  assignedTo: User | null;

  @Prop({ type: String, enum: LeadStage, default: LeadStage.NEW })
  stage: LeadStage;

  @Prop({ type: String, enum: LeadPriority, default: LeadPriority.MEDIUM })
  priority: LeadPriority;

  @Prop({ type: String, maxlength: 100, default: null })
  source: string | null;

  @Decimal(2, { nullable: true })
  estimated_value: number | null;

  @Prop({ type: Date, default: null })
  follow_up_at: Date | null;

  @Prop({ type: Date, default: null })
  reminder_sent_at: Date | null;

  @Prop({ type: String, maxlength: 500, default: null })
  reminder_note: string | null;

  @Prop({ type: String, maxlength: 500, default: null })
  close_reason: string | null;

  @RefId({ nullable: true })
  closed_by: string | null;

  @BelongsTo(() => User, 'closed_by', { onDelete: 'SET NULL', eager: true })
  closedByUser: User | null;

  @Prop({ type: Date, default: null })
  closed_at: Date | null;

  @HasMany(() => LeadNote, 'lead_id')
  notes: LeadNote[];

  @HasMany(() => LeadInterest, 'lead_id')
  interests: LeadInterest[];

}
