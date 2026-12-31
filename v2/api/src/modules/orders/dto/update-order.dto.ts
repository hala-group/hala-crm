import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateOrderDto } from './create-order.dto';

/** What an order belongs to and its payments are not changed by editing it. */
export class UpdateOrderDto extends PartialType(
  OmitType(CreateOrderDto, ['domain_id', 'customer_id', 'lead_id', 'renewal_of', 'paid_amount', 'is_historical']),
) {}
