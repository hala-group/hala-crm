import {
  IsArray, IsBoolean, IsEmail, IsInt, IsISO4217CurrencyCode, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';
import { IsCountry } from '../../../common/validators/is-country';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateTenantDto {
  @ApiPropertyOptional({ description: 'The name of the company' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @IsOptional()
  name?: string;

  @ApiPropertyOptional({ description: 'Admin email of the company' })
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({ description: 'Currency of new orders. Cannot change once there are orders', example: 'USD' })
  @IsISO4217CurrencyCode({ message: 'العملة غير صالحة' })
  @IsOptional()
  currency?: string;

  @ApiPropertyOptional({ description: 'Country of the company, for phone numbers without a country code', example: 'TR' })
  @IsCountry()
  @IsOptional()
  country?: string;

  @ApiPropertyOptional({ description: 'Timezone' })
  @IsString()
  @IsOptional()
  timezone?: string;

  @ApiPropertyOptional({ description: 'Working days of the week' })
  @IsArray()
  @IsOptional()
  work_days?: string[];

  @ApiPropertyOptional({ description: 'Shift start time (e.g. 22:00)' })
  @IsString()
  @IsOptional()
  shift_start_time?: string;

  @ApiPropertyOptional({ description: 'Shift end time (e.g. 07:00)' })
  @IsString()
  @IsOptional()
  shift_end_time?: string;

  @ApiPropertyOptional({ description: 'Grace period for tardiness in minutes' })
  @IsNumber()
  @IsOptional()
  grace_period_minutes?: number;

  @ApiPropertyOptional({ description: 'Maximum minutes after shift start a session counts as late before out-of-shift (default 180)' })
  @IsNumber()
  @IsOptional()
  max_late_minutes?: number;

  @ApiPropertyOptional({ description: 'Minimum session duration in minutes to count toward shift attendance (default 30)' })
  @IsNumber()
  @IsOptional()
  min_session_minutes?: number;

  @ApiPropertyOptional({ description: 'Minutes of absence during working hours before administrators are told: 5 to 480, or 0 for never' })
  @IsInt()
  @Min(5, { message: 'مدة الغياب من 5 إلى 480 دقيقة، أو 0 لإيقاف التنبيه' })
  @Max(480, { message: 'مدة الغياب من 5 إلى 480 دقيقة، أو 0 لإيقاف التنبيه' })
  @ValidateIf((dto: UpdateTenantDto) => dto.absence_alert_minutes !== undefined && dto.absence_alert_minutes !== 0)
  absence_alert_minutes?: number;

  @ApiPropertyOptional({ description: 'Shift timezone' })
  @IsString()
  @IsOptional()
  shift_timezone?: string;

  @ApiPropertyOptional({ description: 'Require company device for attendance' })
  @IsBoolean()
  @IsOptional()
  require_company_device?: boolean;

  @ApiPropertyOptional({ description: 'Auto logout after minutes from shift end' })
  @IsNumber()
  @IsOptional()
  auto_logout_after_minutes?: number;

  @ApiPropertyOptional({ description: 'Days before expiry to flag renewal reminder (default 30)' })
  @IsInt()
  @Min(1)
  @Max(365)
  @IsOptional()
  renewal_reminder_days?: number;

  @ApiPropertyOptional({ description: 'WhatsApp renewal reminder message template' })
  @IsString()
  @IsOptional()
  renewal_reminder_template?: string;

  @ApiPropertyOptional({ description: 'Name printed on invoices; the company name when empty' })
  @IsString()
  @MaxLength(255)
  @IsOptional()
  invoice_name?: string;

  @ApiPropertyOptional({ description: 'Address printed on invoices' })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  invoice_address?: string;

  @ApiPropertyOptional({ description: 'Phone printed on invoices' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  invoice_phone?: string;

  @ApiPropertyOptional({ description: 'E-mail printed on invoices' })
  @ValidateIf((dto: UpdateTenantDto) => Boolean(dto.invoice_email))
  @IsEmail({}, { message: 'بريد الفاتورة غير صالح' })
  invoice_email?: string;

  @ApiPropertyOptional({ description: 'Website printed on invoices' })
  @IsString()
  @MaxLength(255)
  @IsOptional()
  invoice_website?: string;

  @ApiPropertyOptional({ description: 'Tax or registration number printed on invoices' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  invoice_tax_number?: string;

  @ApiPropertyOptional({ description: 'Closing text of invoices' })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  invoice_footer?: string;
}
