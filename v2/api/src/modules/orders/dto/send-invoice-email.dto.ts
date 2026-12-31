import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendInvoiceEmailDto {
  @IsOptional()
  @IsEmail({}, { message: 'يرجى إدخال عنوان بريد إلكتروني صحيح' })
  recipientEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'يجب ألا تتجاوز الرسالة المخصصة 1000 حرف' })
  customMessage?: string;
}
