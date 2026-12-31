import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsCountry } from '../../../common/validators/is-country';

export class CreateCustomerDto {
  @ApiProperty({ description: 'اسم العميل الكامل', example: 'محمد علي' })
  @IsString()
  @IsNotEmpty({ message: 'اسم العميل مطلوب' })
  @MaxLength(255)
  name: string;

  @ApiProperty({ description: 'رقم هاتف العميل', example: '+905321234567' })
  @IsString()
  @IsNotEmpty({ message: 'رقم الهاتف مطلوب' })
  @MaxLength(50)
  phone: string;

  @ApiPropertyOptional({ description: 'البريد الإلكتروني', example: 'mohammed@example.com' })
  @IsOptional()
  @IsEmail({}, { message: 'صيغة البريد الإلكتروني غير صالحة' })
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ description: 'عناوين بريد أخرى يراسلنا منها العميل', type: [String] })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : item)) : value)
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsEmail({}, { each: true, message: 'صيغة أحد عناوين البريد غير صالحة' })
  other_emails?: string[];

  @ApiPropertyOptional({ description: 'المدينة', example: 'إسطنبول' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ description: 'الدولة: رمزها من حرفين. تؤخذ من رقم الهاتف إن لم تُحدد', example: 'TR' })
  @IsOptional()
  @IsCountry()
  country?: string;

  @ApiPropertyOptional({ description: 'العنوان بالتفصيل', example: 'شارع الاستقلال 15، إسطنبول' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional({ description: 'خط العرض الجغرافي', example: 30.0444 })
  @IsOptional()
  @IsNumber({}, { message: 'خط العرض يجب أن يكون رقماً' })
  lat?: number;

  @ApiPropertyOptional({ description: 'خط الطول الجغرافي', example: 31.2357 })
  @IsOptional()
  @IsNumber({}, { message: 'خط الطول يجب أن يكون رقماً' })
  lng?: number;

  @ApiPropertyOptional({ description: 'مصدر العميل (referral, facebook, direct...)', example: 'referral' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;
}
