import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique, IsArray, IsBoolean, IsEmail, IsEnum, IsInt, IsMongoId, IsNotEmpty, IsNumber, IsOptional, IsString, IsUrl,
  Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { ServiceType } from '../entities/service.entity';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

const InvoiceText = (length: number): PropertyDecorator => (target, property) => {
  ApiPropertyOptional({ type: String, nullable: true, maxLength: length, description: 'Taken from the company when empty' })(target, property);
  Transform(trimmed)(target, property);
  IsOptional()(target, property);
  IsString()(target, property);
  MaxLength(length)(target, property);
};

export class DomainInvoiceDto {
  @InvoiceText(255)
  invoice_name?: string | null;

  @InvoiceText(500)
  invoice_address?: string | null;

  @InvoiceText(100)
  invoice_phone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimmed)
  @ValidateIf((dto: DomainInvoiceDto) => Boolean(dto.invoice_email))
  @IsEmail({}, { message: 'البريد الإلكتروني للفاتورة غير صحيح' })
  @MaxLength(255)
  invoice_email?: string | null;

  @InvoiceText(255)
  invoice_website?: string | null;

  @InvoiceText(100)
  invoice_tax_number?: string | null;

  @InvoiceText(1000)
  invoice_footer?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'The mailbox that invoices leave from; any of the company' })
  @IsOptional()
  @IsMongoId()
  invoice_mailbox_id?: string | null;
}

export class CreateDomainDto {
  @ApiProperty({ example: 'الدراسة بالخارج' })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'اسم المجال مطلوب' })
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: '#4F46E5' })
  @IsOptional()
  @Matches(/^#[0-9a-f]{6}$/i, { message: 'اللون غير صالح' })
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sort_order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
export class UpdateDomainDto extends PartialType(CreateDomainDto) {}

export class CreateServiceDto {
  @ApiProperty({ example: 'تأشيرة سياحية' })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'اسم الخدمة مطلوب' })
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @ApiPropertyOptional({ example: 'https://example.com/service', description: 'لينك الخدمة' })
  @Transform(trimmed)
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: 'لينك الخدمة غير صحيح' })
  @MaxLength(500)
  link?: string | null;

  @ApiPropertyOptional({ enum: ServiceType })
  @IsOptional()
  @IsEnum(ServiceType)
  type?: ServiceType;

  @ApiPropertyOptional({ description: 'مدة الفترة بالشهور للخدمة المتجددة' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  duration_months?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  default_price?: number | null;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'رمز العملة ثلاثة أحرف مثل USD' })
  currency?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sort_order?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
export class UpdateServiceDto extends PartialType(CreateServiceDto) {}

export class MemberAccessDto {
  @ApiPropertyOptional({ description: 'كل أرقام المجال، بما فيها ما يضاف لاحقاً' })
  @IsOptional()
  @IsBoolean()
  all_accounts?: boolean;

  @ApiPropertyOptional({ type: [String], description: 'أرقام واتساب المسموحة' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsMongoId({ each: true })
  account_ids?: string[];
}

export class UserDomainDto extends MemberAccessDto {
  @ApiProperty()
  @IsMongoId()
  domain_id: string;
}

export class SetUserDomainsDto {
  @ApiProperty({ type: [UserDomainDto], description: 'كل مجالات المستخدم؛ ما لا يرد هنا يُزال' })
  @IsArray()
  @ArrayUnique((item: UserDomainDto) => item.domain_id)
  @ValidateNested({ each: true })
  @Type(() => UserDomainDto)
  domains: UserDomainDto[];
}
