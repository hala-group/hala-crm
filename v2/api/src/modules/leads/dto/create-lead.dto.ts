import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsMongoId,
  IsDateString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { IsCountry } from '../../../common/validators/is-country';
import { LeadPriority, LeadStage } from '../entities/lead.entity';

export class CreateLeadCustomerDto {
  @ApiProperty({ description: 'اسم العميل الكامل', example: 'محمد أحمد' })
  @IsString({ message: 'اسم العميل يجب أن يكون نصاً' })
  @IsNotEmpty({ message: 'اسم العميل مطلوب' })
  name: string;

  @ApiProperty({ description: 'رقم هاتف العميل', example: '+905321234567' })
  @IsString({ message: 'رقم الهاتف يجب أن يكون نصاً' })
  @IsNotEmpty({ message: 'رقم الهاتف مطلوب' })
  phone: string;

  @ApiPropertyOptional({ description: 'المدينة', example: 'إسطنبول' })
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({ description: 'الدولة: رمزها من حرفين. تؤخذ من رقم الهاتف إن لم تُحدد', example: 'TR' })
  @IsOptional()
  @IsCountry()
  country?: string;

  @ApiPropertyOptional({ description: 'العنوان بالتفصيل' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ description: 'البريد الإلكتروني' })
  @IsOptional()
  @IsString()
  email?: string;
}

export class CreateLeadDto {
  @ApiPropertyOptional({ description: 'المجال. إلزامي إن كان للمستخدم أكثر من مجال' })
  @IsOptional()
  @IsMongoId({ message: 'معرف المجال غير صالح' })
  domain_id?: string;

  @ApiPropertyOptional({
    description: 'معرف العميل (UUID) إذا كان مسجلاً مسبقاً',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsOptional()
  @IsMongoId({ message: 'معرف العميل غير صالح' })
  customer_id?: string;

  @ApiPropertyOptional({
    description: 'بيانات العميل لإنشائه تلقائياً إذا لم يكن مسجلاً مسبقاً',
    type: CreateLeadCustomerDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateLeadCustomerDto)
  customer?: CreateLeadCustomerDto;

  @ApiPropertyOptional({
    description: 'معرف الموظف المسؤول (UUID)',
    example: 'b1eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
  })
  @IsOptional()
  @IsMongoId({ message: 'معرف الموظف غير صالح' })
  assigned_to?: string;

  @ApiPropertyOptional({
    enum: LeadStage,
    default: LeadStage.NEW,
    description: 'مرحلة العميل المحتمل',
  })
  @IsOptional()
  @IsEnum(LeadStage, { message: 'المرحلة المحددة غير صالحة' })
  stage?: LeadStage;

  @ApiPropertyOptional({
    enum: LeadPriority,
    default: LeadPriority.MEDIUM,
    description: 'أولوية المتابعة',
  })
  @IsOptional()
  @IsEnum(LeadPriority, { message: 'الأولوية المحددة غير صالحة' })
  priority?: LeadPriority;

  @ApiPropertyOptional({
    description: 'مصدر العميل (facebook, referral, whatsapp...)',
    example: 'إعلان فيسبوك',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;

  @ApiPropertyOptional({
    description: 'القيمة المالية المتوقعة',
    example: 120.0,
  })
  @IsOptional()
  @IsNumber({}, { message: 'القيمة المتوقعة يجب أن تكون رقماً' })
  estimated_value?: number;

  @ApiPropertyOptional({
    description: 'موعد وتاريخ المتابعة القادمة (ISO Date)',
    example: '2026-10-01T14:00:00Z',
  })
  @IsOptional()
  @IsDateString({}, { message: 'تاريخ المتابعة يجب أن يكون بصيغة ISO صالحة' })
  follow_up_at?: string;

  @ApiPropertyOptional({
    description: 'ملاحظة أولية تُضاف تلقائياً إلى الـ Timeline (نص أو مصفوفة ملاحظات)',
    example: 'يسأل عن الأسعار ومدة التنفيذ',
  })
  @IsOptional()
  notes?: any;

  @ApiPropertyOptional({
    description: 'ملاحظة مخصصة لموعد التذكير',
    example: 'الاتصال بالعميل لمعرفة رده على العرض',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reminder_note?: string;

  @ApiPropertyOptional({ type: [String], description: 'الخدمات التي يهتم بها العميل، من المجال نفسه' })
  @IsOptional()
  @IsArray({ message: 'الخدمات يجب أن تكون قائمة' })
  @ArrayMaxSize(100)
  @IsMongoId({ each: true, message: 'معرف الخدمة غير صالح' })
  service_ids?: string[];
}
