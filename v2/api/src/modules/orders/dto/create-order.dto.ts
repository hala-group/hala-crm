import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsMongoId, IsNotEmpty, IsNumber,
  IsOptional, IsString, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { IsCountry } from '../../../common/validators/is-country';
import { OrderStatus } from '../entities/order.entity';
import { AddExtraItemDto } from './add-extra-item.dto';

export class OrderCustomerDto {
  @ApiPropertyOptional({ description: 'اسم العميل' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiProperty({ description: 'رقم الهاتف. دون رمز الدولة يُعتبر من دولة الشركة', example: '+905321234567' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  phone: string;

  @ApiPropertyOptional({ description: 'البريد الإلكتروني' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ description: 'المدينة' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ description: 'الدولة: رمزها من حرفين. تؤخذ من رقم الهاتف إن لم تُحدد', example: 'TR' })
  @IsOptional()
  @IsCountry()
  country?: string;

  @ApiPropertyOptional({ description: 'العنوان' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional({ description: 'خط العرض' })
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({ description: 'خط الطول' })
  @IsOptional()
  @IsNumber()
  lng?: number;
}

export class OrderItemDto {
  @ApiPropertyOptional({ description: 'معرف البند عند تعديل طلب، ليحتفظ باسم الخدمة وقت البيع' })
  @IsOptional()
  @IsMongoId()
  id?: string;

  @ApiProperty({ description: 'الخدمة، من مجال الطلب' })
  @IsMongoId({ message: 'معرف الخدمة غير صالح' })
  service_id: string;

  @ApiProperty({ description: 'سعر الوحدة بعملة الطلب', example: 1500 })
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'سعر الخدمة غير صالح' })
  @Min(0, { message: 'سعر الخدمة لا يمكن أن يكون سالباً' })
  @Max(1_000_000_000)
  unit_price: number;

  @ApiPropertyOptional({ description: 'الكمية', default: 1 })
  @IsOptional()
  @IsInt({ message: 'الكمية يجب أن تكون عدداً صحيحاً' })
  @Min(1, { message: 'الكمية يجب أن تكون 1 على الأقل' })
  @Max(100_000)
  quantity?: number;

  @ApiPropertyOptional({ description: 'مدة الخدمة المتجددة بالشهور إن اختلفت عن مدتها المعتادة' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  duration_months?: number;

  @ApiPropertyOptional({ description: 'تاريخ انتهاء الخدمة المتجددة إن اختلف عن المحسوب' })
  @IsOptional()
  @IsDateString()
  expires_at?: string;
}

export class CreateOrderDto {
  @ApiPropertyOptional({ description: 'المجال. يؤخذ من العميل المحتمل إن وُجد، وإلا فهو إلزامي إن كان للمستخدم أكثر من مجال' })
  @IsOptional()
  @IsMongoId({ message: 'معرف المجال غير صالح' })
  domain_id?: string;

  @ApiProperty({ description: 'بنود الطلب: خدمة واحدة على الأقل', type: [OrderItemDto] })
  @IsArray({ message: 'بنود الطلب مطلوبة' })
  @ArrayNotEmpty({ message: 'اختر خدمة واحدة على الأقل' })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  @ApiPropertyOptional({ description: 'عميل مسجل' })
  @IsOptional()
  @IsMongoId()
  customer_id?: string;

  @ApiPropertyOptional({ description: 'بيانات العميل إن لم يُحدد عميل مسجل', type: OrderCustomerDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => OrderCustomerDto)
  customer?: OrderCustomerDto;

  @ApiPropertyOptional({ description: 'العميل المحتمل الذي تحول إلى هذا الطلب' })
  @IsOptional()
  @IsMongoId()
  lead_id?: string;

  @ApiPropertyOptional({ description: 'الطلب الذي يجدده هذا الطلب' })
  @IsOptional()
  @IsMongoId()
  renewal_of?: string;

  @ApiPropertyOptional({ description: 'الموظف المسؤول' })
  @IsOptional()
  @IsMongoId()
  assigned_to?: string;

  @ApiPropertyOptional({ description: 'الموظف الذي جلب الطلب' })
  @IsOptional()
  @IsMongoId()
  fetched_by_user_id?: string;

  @ApiPropertyOptional({ description: 'الموظف الذي أنهى الطلب' })
  @IsOptional()
  @IsMongoId()
  closed_by_user_id?: string;

  @ApiPropertyOptional({ description: 'المبلغ المدفوع الآن. يُعتبر الطلب مدفوعاً بالكامل إن لم يُحدد' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'المبلغ المدفوع غير صالح' })
  @Min(0, { message: 'المبلغ المدفوع لا يمكن أن يكون سالباً' })
  paid_amount?: number;

  @ApiPropertyOptional({ description: 'طريقة الدفع' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  payment_method?: string;

  @ApiPropertyOptional({ description: 'تاريخ بداية الطلب (الآن إن لم يُحدد)' })
  @IsOptional()
  @IsDateString()
  starts_at?: string;

  @ApiPropertyOptional({ description: 'طلب قديم يُسجل للأرشيف' })
  @IsOptional()
  @IsBoolean()
  is_historical?: boolean;

  @ApiPropertyOptional({ enum: OrderStatus, default: OrderStatus.NEW })
  @IsOptional()
  @IsEnum(OrderStatus, { message: 'حالة الطلب غير صالحة' })
  status?: OrderStatus;

  @ApiPropertyOptional({ description: 'رابط إثبات الدفع' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  payment_proof_url?: string;

  @ApiPropertyOptional({ description: 'ملاحظات' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'رسوم أو خصومات إضافية', type: [AddExtraItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AddExtraItemDto)
  extra_items?: AddExtraItemDto[];
}
