import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, InDomains, Index, RefId, RefIds } from '../../../database/entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';
import { LeadDistribution } from './lead-distribution.entity';
import { ContactOutcome } from './lead-note.entity';
import { Lead } from './lead.entity';

export enum QueueStatus {
  /** Nobody but administrators can see it yet, and there is no lead. */
  WAITING = 'waiting',
  /** In the current batch of the employee, without feedback. */
  OPEN = 'open',
  DONE = 'done',
  /** Left without feedback: the lead was given to someone else or deleted, or the customer already had one. */
  DROPPED = 'dropped',
}

/** One number of a list. The lead is created when the batch opens. */
@Entity('lead_queue_items')
@InDomains({ domain: 'domain_id' })
@Index(['tenant_id', 'user_id', 'status', 'created_at', 'position'])
@Index(['tenant_id', 'distribution_id', 'position'])
@Index(['tenant_id', 'domain_id', 'phone'])
@Index(['tenant_id', 'lead_id'])
export class LeadQueueItem extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @RefId()
  distribution_id: string;

  @BelongsTo(() => LeadDistribution, 'distribution_id', { onDelete: 'CASCADE' })
  distribution: LeadDistribution;

  @RefId({ nullable: true })
  user_id: string | null;

  @BelongsTo(() => User, 'user_id', { onDelete: 'SET NULL' })
  user: User | null;

  /** Place in the file. */
  @Prop({ type: Number, required: true })
  position: number;

  @Prop({ type: String, enum: QueueStatus, default: QueueStatus.WAITING })
  status: QueueStatus;

  /** Counts the batches of one employee in one list, from 1. */
  @Prop({ type: Number, default: null })
  batch: number | null;

  /** With "+" and the country code. */
  @Prop({ type: String, maxlength: 20, required: true })
  phone: string;

  @Prop({ type: String, maxlength: 255, default: null })
  name: string | null;

  @Prop({ type: String, maxlength: 254, default: null })
  email: string | null;

  @Prop({ type: String, maxlength: 100, default: null })
  city: string | null;

  /** Two-letter code. */
  @Prop({ type: String, maxlength: 2, default: null })
  country: string | null;

  @Prop({ type: String, maxlength: 100, default: null })
  source: string | null;

  @Prop({ type: String, maxlength: 2000, default: null })
  notes: string | null;

  @RefIds()
  service_ids: string[];

  @RefId({ nullable: true })
  lead_id: string | null;

  @BelongsTo(() => Lead, 'lead_id', { onDelete: 'SET NULL' })
  lead: Lead | null;

  @Prop({ type: Date, default: null })
  opened_at: Date | null;

  /** When feedback was recorded, or when it left the batch without. */
  @Prop({ type: Date, default: null })
  finished_at: Date | null;

  @Prop({ type: String, enum: [...Object.values(ContactOutcome), null], default: null })
  outcome: ContactOutcome | null;

  /** What the employee wrote, or why there is no feedback. */
  @Prop({ type: String, default: null })
  feedback: string | null;
}
