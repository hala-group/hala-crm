import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Decimal, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Order } from './order.entity';

export enum PaymentStatus {
  PAID = 'paid',
  PENDING = 'pending',
  REFUNDED = 'refunded',
  FAILED = 'failed',
}

@Entity('payments')
@Index(['tenant_id', 'order_id'])
@Index(['tenant_id', 'invoice_number'], { unique: true })
export class Payment extends TenantBaseEntity {
  @RefId()
  order_id: string;

  @BelongsTo(() => Order, 'order_id', { onDelete: 'CASCADE' })
  order: Order;

  @Prop({ type: String, maxlength: 20, required: true })
  invoice_number: string;

  @Decimal(2)
  amount: number;

  @Prop({ type: String, enum: PaymentStatus, default: PaymentStatus.PAID })
  status: PaymentStatus;

  @Prop({ type: String, maxlength: 100, required: true })
  payment_method: string;

  @Prop({ type: Date, default: () => new Date() })
  payment_date: Date;

  @Prop({ type: String, default: null })
  notes: string;
}
