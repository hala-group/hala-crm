import { BadRequestException, Injectable } from '@nestjs/common';
import { addMonths } from '../../common/utils/dates.util';
import { In, InjectRepository, Not, Repository } from '../../database';
import { Service, ServiceType } from '../domains/entities/service.entity';
import { InterestStatus, LeadInterest } from '../leads/entities/lead-interest.entity';
import { OrderItemDto } from './dto/create-order.dto';
import { OrderItem } from './entities/order-item.entity';
import { Order, OrderStatus } from './entities/order.entity';

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** The services of orders: what was sold, until when it lasts, and what that means for the lead. */
@Injectable()
export class OrderItemsService {
  constructor(
    @InjectRepository(OrderItem) private readonly items: Repository<OrderItem>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Service) private readonly services: Repository<Service>,
    @InjectRepository(LeadInterest) private readonly interests: Repository<LeadInterest>,
  ) {}

  /**
   * Items for an order, not stored yet. Items it has already keep the name and type of the moment of sale.
   * A stopped service is refused unless the order has it already or `allowStopped` is set.
   */
  async build(
    order: { tenant_id: string; domain_id: string; starts_at: Date },
    inputs: OrderItemDto[],
    existing: OrderItem[] = [],
    { allowStopped = false, startChanged = false } = {},
  ): Promise<OrderItem[]> {
    const { tenant_id, domain_id, starts_at } = order;
    const services = await this.services.find({
      where: { tenant_id, domain_id, id: In([...new Set(inputs.map(({ service_id }) => service_id))]) },
    });
    return inputs.map((input, position) => {
      const same = existing.find(({ id }) => id === input.id);
      if (input.id && !same) throw new BadRequestException('أحد البنود غير تابع لهذا الطلب');
      const old = same?.service_id === input.service_id ? same : undefined;
      const service = services.find(({ id }) => id === input.service_id);
      if (!service) throw new BadRequestException('إحدى الخدمات المحددة لا تتبع مجال الطلب');
      const sold = existing.some(({ service_id }) => service_id === service.id);
      if (!service.is_active && !sold && !allowStopped)
        throw new BadRequestException(`الخدمة "${service.name}" متوقفة`);

      const item = old ?? this.items.create({ tenant_id, service_id: service.id, name: service.name, type: service.type });
      const recurring = item.type === ServiceType.RECURRING;
      const months = recurring ? (input.duration_months ?? old?.duration_months ?? service.duration_months ?? 1) : null;
      if (!months) item.expires_at = null;
      else if (input.expires_at) item.expires_at = new Date(input.expires_at);
      else if (!old || startChanged || old.duration_months !== months) item.expires_at = addMonths(starts_at, months);
      item.duration_months = months;
      item.position = position;
      item.unit_price = input.unit_price;
      item.quantity = input.quantity ?? old?.quantity ?? 1;
      item.total = cents(item.unit_price * item.quantity);
      return item;
    });
  }

  /** Sets what an order says about its items: its price, its total and when it ends. */
  summarize(order: Order, items: OrderItem[]): void {
    order.price = cents(items.reduce((sum, { total }) => sum + total, 0));
    order.extra_amount = cents((order.extra_items ?? []).reduce((sum, { amount }) => sum + Number(amount), 0));
    order.total_amount = cents(order.price + order.extra_amount);
    if (order.total_amount < 0) throw new BadRequestException('إجمالي الطلب لا يمكن أن يكون أقل من صفر');
    const ends = items.flatMap(({ expires_at }) => (expires_at ? [expires_at.getTime()] : []));
    order.expires_at = ends.length ? new Date(Math.min(...ends)) : null;
  }

  /** Stores the items of an order in place of the ones it had. */
  async store(orderId: string, items: OrderItem[], existing: OrderItem[] = []): Promise<void> {
    const kept = new Set(items.map(({ id }) => id));
    await this.items.remove(existing.filter(({ id }) => !kept.has(id)));
    for (const item of items) item.order_id = orderId;
    await this.items.save(items);
  }

  /**
   * Marks services of a lead as ordered while one of its orders holds them, and as wanted again once none does.
   * Called after every change of an order, with the services that may be affected.
   */
  async syncLead(tenant_id: string, lead_id: string | null, serviceIds: string[], userId?: string | null): Promise<void> {
    const affected = [...new Set(serviceIds)];
    if (!lead_id || affected.length === 0) return;
    const orders = await this.orders.find({
      where: { tenant_id, lead_id, status: Not(OrderStatus.CANCELLED) },
      select: { id: true },
    });
    const sold = await this.items.find({
      where: { tenant_id, order_id: In(orders.map(({ id }) => id)), service_id: In(affected) },
    });
    const held = new Set(sold.map(({ service_id }) => service_id));
    const interests = await this.interests.find({ where: { tenant_id, lead_id, service_id: In(affected) } });
    for (const interest of interests) {
      if (held.has(interest.service_id)) interest.status = InterestStatus.ORDERED;
      else if (interest.status === InterestStatus.ORDERED) interest.status = InterestStatus.INTERESTED;
    }
    const known = new Set(interests.map(({ service_id }) => service_id));
    const added = [...held]
      .filter((id) => !known.has(id))
      .map((service_id) =>
        this.interests.create({ tenant_id, lead_id, service_id, status: InterestStatus.ORDERED, added_by: userId ?? null }),
      );
    await this.interests.save([...interests, ...added]);
  }
}
