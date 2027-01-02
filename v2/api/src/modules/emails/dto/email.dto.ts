import { ApiProperty, ApiPropertyOptional, PartialType, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsInt, IsMongoId, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

const Trimmed = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const IsHost = () => Matches(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i, { message: 'اكتب اسم الخادم فقط، مثل imap.example.com' });
const IsPort = () => (target: object, property: string) => {
  IsInt()(target, property);
  Min(1)(target, property);
  Max(65535)(target, property);
};

export class CreateMailboxDto {
  @ApiPropertyOptional({ description: 'Needed when the company has several domains' })
  @IsOptional()
  @IsMongoId()
  domain_id?: string;

  @ApiProperty({ example: 'imap.example.com' })
  @Trimmed()
  @IsHost()
  @MaxLength(253)
  imap_host: string;

  @ApiProperty({ example: 993, description: '143 uses STARTTLS; every other port starts encrypted' })
  @IsPort()
  imap_port: number;

  @ApiProperty({ example: 'smtp.example.com' })
  @Trimmed()
  @IsHost()
  @MaxLength(253)
  smtp_host: string;

  @ApiProperty({ example: 465, description: '465 starts encrypted; every other port uses STARTTLS' })
  @IsPort()
  smtp_port: number;

  @ApiProperty()
  @Trimmed()
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  username: string;

  @ApiProperty({ description: 'Stored encrypted and never returned' })
  @IsString()
  @IsNotEmpty({ message: 'كلمة مرور البريد مطلوبة' })
  @MaxLength(1024)
  password: string;

  @ApiPropertyOptional({ description: 'The name that customers see' })
  @IsOptional()
  @Trimmed()
  @IsString()
  @MaxLength(200)
  from_name?: string;

  @ApiProperty({ description: 'The address that replies are sent from' })
  @Trimmed()
  @IsEmail({}, { message: 'صيغة عنوان البريد غير صالحة' })
  @MaxLength(254)
  from_address: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ type: [String], nullable: true, description: 'The employees who use it, besides administrators. Null: everyone in its domain' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsMongoId({ each: true })
  user_ids?: string[] | null;
}

export class UpdateMailboxDto extends PartialType(CreateMailboxDto) {}

export class EmailListDto extends PickType(PaginationQueryDto, ['page', 'pageSize'] as const) {}

export class EmailReplyDto {
  @ApiProperty({ description: 'Chosen by the browser; the same ID never sends twice' })
  @IsUUID()
  client_id: string;

  @ApiProperty()
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: 'اكتب نص الرد' })
  @MaxLength(50_000)
  text: string;
}

export class NewEmailDto extends EmailReplyDto {
  @ApiProperty({ description: 'The mailbox to send from. It must be in a domain of the customer' })
  @IsMongoId()
  mailbox_id: string;

  @ApiProperty({ description: 'An address of the customer, or a new one, which is then remembered' })
  @Trimmed()
  @IsEmail({}, { message: 'صيغة عنوان البريد غير صالحة' })
  @MaxLength(254)
  to: string;

  @ApiProperty()
  @Trimmed()
  @IsString()
  @IsNotEmpty({ message: 'اكتب عنوان الرسالة' })
  @MaxLength(300)
  @Matches(/^[^\r\n]*$/, { message: 'عنوان الرسالة سطر واحد' })
  subject: string;
}

export class EmailLinkDto {
  @ApiProperty()
  @IsMongoId()
  customer_id: string;
}
