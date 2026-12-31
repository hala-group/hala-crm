import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Decimal, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Service, ServiceType } from '../../domains/entities/service.entity';
import { Order } from './order.entity';

/** A service sold in an order, as it was at the moment of sale. Later changes to the service do not reach it. */
@Entity('order_items')
@Index(['tenant_id', 'order_id'])
@Index(['tenant_id', 'service_id'])
export class OrderItem extends TenantBaseEntity {
  @RefId()
  order_id: string;

  @BelongsTo(() => Order, 'order_id', { onDelete: 'CASCADE' })
  order: Order;

  @RefId()
  service_id: string;

  @BelongsTo(() => Service, 'service_id')
  service: Service;

  /** Place in the order, from 0. */
  @Prop({ type: Number, default: 0 })
  position: number;

  @Prop({ type: String, maxlength: 255, required: true })
  name: string;

  @Prop({ type: String, required: true })
  type: ServiceType;

  /** Period of a recurring service. */
  @Prop({ type: Number, default: null })
  duration_months: number | null;

  @Decimal(2)
  unit_price: number;

  @Prop({ type: Number, default: 1 })
  quantity: number;

  @Decimal(2)
  total: number;

  /** End of a recurring service. */
  @Prop({ type: Date, default: null })
  expires_at: Date | null;
}
