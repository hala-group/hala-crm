import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { WhatsAppAccountStatus } from '../entities/whatsapp-account.entity';

export class CreateWhatsappAccountDto {
  @ApiPropertyOptional({ description: 'المجال الذي يتبعه الرقم. إلزامي إن كان للشركة أكثر من مجال' })
  @IsOptional()
  @IsMongoId({ message: 'معرف المجال غير صالح' })
  domain_id?: string;

  @ApiProperty({ description: 'اسم الرقم داخل النظام', example: 'مبيعات التأشيرات' })
  @IsNotEmpty({ message: 'اسم الرقم مطلوب' })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ description: 'هل تبدأ منه محادثات المجال الجديدة؟', default: false })
  @IsOptional()
  @IsBoolean()
  is_default?: boolean;

  @ApiPropertyOptional({ enum: WhatsAppAccountStatus, default: WhatsAppAccountStatus.ACTIVE })
  @IsOptional()
  @IsEnum(WhatsAppAccountStatus)
  status?: WhatsAppAccountStatus;
}

export class UpdateWhatsappAccountDto extends PartialType(CreateWhatsappAccountDto) {}
