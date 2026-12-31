import { Prop } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import { BelongsTo, Decimal, Entity, HasMany, InDomains, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Lead } from '../../leads/entities/lead.entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';
import { OrderItem } from './order-item.entity';
import { Payment } from './payment.entity';

/** How far the work is. Whether recurring services have ended follows from `expires_at`. */
export enum OrderStatus {
  NEW = 'new',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

@Entity('orders')
@InDomains({ domain: 'domain_id' })
@Index(['tenant_id', 'domain_id', 'status'])
@Index(['tenant_id', 'status'])
@Index(['tenant_id', 'customer_id'])
@Index(['tenant_id', 'lead_id'])
@Index(['tenant_id', 'expires_at'])
@Index(['renewed_by_id'])
@Index(['tenant_id', 'order_number'], { unique: true })
export class Order extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @Prop({ type: String, maxlength: 20, required: true })
  order_number: string;

  @RefId()
  customer_id: string;

  @BelongsTo(() => Customer, 'customer_id')
  customer: Customer;

  @RefId({ nullable: true })
  lead_id: string | null;

  @BelongsTo(() => Lead, 'lead_id')
  lead: Lead;

  @RefId({ nullable: true })
  assigned_to: string | null;

  @BelongsTo(() => User, 'assigned_to', { onDelete: 'SET NULL' })
  assignedUser: User;

  @RefId({ nullable: true })
  fetched_by_user_id: string | null;

  @BelongsTo(() => User, 'fetched_by_user_id', { onDelete: 'SET NULL' })
  fetchedByUser: User;

  @RefId({ nullable: true })
  closed_by_user_id: string | null;

  @BelongsTo(() => User, 'closed_by_user_id', { onDelete: 'SET NULL' })
  closedByUser: User;

  @Prop({ type: String, maxlength: 50, default: null })
  created_by_role: string | null;

  /** Currency of every amount of this order and its payments. */
  @Prop({ type: String, maxlength: 10, required: true })
  currency: string;

  /** Sum of the items. */
  @Decimal(2)
  price: number;

  @Prop({ type: String, maxlength: 100, default: null })
  payment_method: string | null;

  @Prop({ type: String, enum: OrderStatus, default: OrderStatus.NEW })
  status: OrderStatus;

  @Prop({ type: Date, default: () => new Date() })
  starts_at: Date;

  /** When the first recurring service ends; none for orders without one. */
  @Prop({ type: Date, default: null })
  expires_at: Date | null;

  /** The order that renewed this one, which ends its reminders. */
  @RefId({ nullable: true })
  renewed_by_id: string | null;

  @BelongsTo(() => Order, 'renewed_by_id', { onDelete: 'SET NULL' })
  renewedBy: Order | null;

  @Prop({ type: String, maxlength: 500, default: null })
  payment_proof_url: string | null;

  @Prop({ type: String, default: null })
  notes: string | null;

  @Prop({ type: Boolean, default: false })
  is_historical: boolean;

  @Prop({ type: Date, default: null })
  historical_order_date: Date | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  extra_items: Array<{
    id: string;
    title: string;
    amount: number;
    category?: string;
    notes?: string;
    created_at?: string;
  }>;

  @Decimal(2, { default: 0 })
  extra_amount: number;

  @Decimal(2, { default: 0 })
  total_amount: number;

  @HasMany(() => OrderItem, 'order_id')
  items: OrderItem[];

  @HasMany(() => Payment, 'order_id')
  payments: Payment[];
}
