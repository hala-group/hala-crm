import { LessThan, LessThanOrEqual, MoreThanOrEqual, Not, Where } from '../../database';
import { Order, OrderStatus } from './entities/order.entity';

export interface Period {
  from?: string | Date;
  to?: string | Date;
  before?: Date;
}

export const within = ({ from, to, before }: Period) => [
  ...(from ? [MoreThanOrEqual(from)] : []),
  ...(to ? [LessThanOrEqual(to)] : []),
  ...(before ? [LessThan(before)] : []),
];

/** Orders that count as sales of a period. Earlier orders that were imported count on their own date. */
export function soldIn(period: Period): Where<Order> {
  const dates = within(period);
  return {
    status: Not(OrderStatus.CANCELLED),
    ...(dates.length
      ? { or: [{ is_historical: Not(true), created_at: dates }, { is_historical: true, historical_order_date: dates }] }
      : {}),
  };
}

export const soldAt = (order: Pick<Order, 'is_historical' | 'historical_order_date' | 'created_at'>): Date =>
  order.is_historical ? (order.historical_order_date ?? order.created_at) : order.created_at;
