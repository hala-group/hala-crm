import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsMongoId, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class SendInvoiceEmailDto {
  @IsOptional()
  @IsEmail({}, { message: 'يرجى إدخال عنوان بريد إلكتروني صحيح' })
  recipientEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'يجب ألا تتجاوز الرسالة المخصصة 1000 حرف' })
  customMessage?: string;

  @ApiPropertyOptional({ description: 'One of `GET /orders/:id/invoice-senders`; the usual one when left out' })
  @IsOptional()
  @IsMongoId()
  mailbox_id?: string;

  @ApiPropertyOptional({ description: 'Chosen by the browser; the same ID never sends twice from a mailbox' })
  @IsOptional()
  @IsUUID()
  client_id?: string;
}
