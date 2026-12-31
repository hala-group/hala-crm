import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsEnum, IsMongoId } from 'class-validator';
import { OrderStatus } from '../entities/order.entity';

export enum RenewalFilter {
  EXPIRING = 'expiring',
  EXPIRED = 'expired',
}

export class SearchOrdersDto {
  @ApiPropertyOptional({ description: 'Search query for order number or customer name/phone' })
  @IsString()
  @IsOptional()
  query?: string;

  @ApiPropertyOptional({ enum: OrderStatus, description: 'Filter by order status' })
  @IsEnum(OrderStatus)
  @IsOptional()
  status?: OrderStatus;

  @ApiPropertyOptional({ description: 'Filter by customer ID' })
  @IsMongoId()
  @IsOptional()
  customer_id?: string;

  @ApiPropertyOptional({ enum: RenewalFilter, description: 'expiring: تنتهي خلال فترة التذكير. expired: انتهت ولم تُجدد' })
  @IsEnum(RenewalFilter)
  @IsOptional()
  renewal?: RenewalFilter;
}
