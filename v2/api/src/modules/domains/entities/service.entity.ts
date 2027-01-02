import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Decimal, Entity, InDomains, Index, RefId } from '../../../database/entity';
import { Domain } from './domain.entity';

export enum ServiceType {
  ONE_TIME = 'one_time',
  RECURRING = 'recurring',
}

@Entity('services')
@InDomains({ domain: 'domain_id' })
@Index(['domain_id', 'name'], { unique: true })
export class Service extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id', { onDelete: 'CASCADE' })
  domain: Domain;

  @Prop({ type: String, maxlength: 150, required: true })
  name: string;

  /** Explains the service to employees, who may pass it on to customers. */
  @Prop({ type: String, maxlength: 4000, default: null })
  description: string | null;

  /** A page about the service. */
  @Prop({ type: String, maxlength: 500, default: null })
  link: string | null;

  @Prop({ type: String, enum: ServiceType, default: ServiceType.ONE_TIME })
  type: ServiceType;

  /** How long one period lasts. Only for recurring services. */
  @Prop({ type: Number, default: null })
  duration_months: number | null;

  @Decimal(2, { nullable: true })
  default_price: number | null;

  @Prop({ type: String, maxlength: 3, default: null })
  currency: string | null;

  @Prop({ type: Number, default: 0 })
  sort_order: number;

  @Prop({ type: Boolean, default: true })
  is_active: boolean;
}
