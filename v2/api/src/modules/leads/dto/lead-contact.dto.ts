import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize, IsArray, IsDateString, IsEnum, IsIn, IsMongoId, IsOptional, IsString, MaxLength,
} from 'class-validator';
import { ContactOutcome, LeadNoteType } from '../entities/lead-note.entity';

export const contactMethods = [
  LeadNoteType.CALL, LeadNoteType.WHATSAPP, LeadNoteType.MEETING, LeadNoteType.EMAIL,
] as const;

export class RecordContactDto {
  @ApiProperty({ enum: contactMethods, description: 'طريقة التواصل' })
  @IsIn(contactMethods, { message: 'طريقة التواصل غير صالحة' })
  method: (typeof contactMethods)[number];

  @ApiProperty({ enum: ContactOutcome, description: 'نتيجة التواصل' })
  @IsEnum(ContactOutcome, { message: 'نتيجة التواصل غير صالحة' })
  outcome: ContactOutcome;

  @ApiPropertyOptional({ description: 'ملاحظة على التواصل' })
  @IsOptional()
  @IsString({ message: 'الملاحظة يجب أن تكون نصاً' })
  @MaxLength(5000, { message: 'الملاحظة طويلة جداً' })
  note?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'كل الخدمات التي يهتم بها العميل الآن. ما كان مختاراً ولم يعد في القائمة يصبح "غير مهتم". اتركها فارغة لعدم التغيير',
  })
  @IsOptional()
  @IsArray({ message: 'الخدمات يجب أن تكون قائمة' })
  @ArrayMaxSize(100)
  @IsMongoId({ each: true, message: 'معرف الخدمة غير صالح' })
  service_ids?: string[];

  @ApiPropertyOptional({ nullable: true, description: 'موعد المتابعة القادم، أو null لإلغاء الموعد الحالي' })
  @IsOptional()
  @IsDateString({}, { message: 'موعد المتابعة غير صالح' })
  follow_up_at?: string | null;
}

export class LeadFromConversationDto {
  @ApiProperty({ description: 'المحادثة التي يؤخذ منها العميل والمجال' })
  @IsMongoId({ message: 'معرف المحادثة غير صالح' })
  conversation_id: string;

  @ApiPropertyOptional({ description: 'اسم العميل، إن كان غير معروف أو يحتاج تصحيحاً' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ type: [String], description: 'الخدمات التي يهتم بها العميل' })
  @IsOptional()
  @IsArray({ message: 'الخدمات يجب أن تكون قائمة' })
  @ArrayMaxSize(100)
  @IsMongoId({ each: true, message: 'معرف الخدمة غير صالح' })
  service_ids?: string[];

  @ApiPropertyOptional({ description: 'ملاحظة أولية' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  note?: string;

  @ApiPropertyOptional({ description: 'موعد المتابعة' })
  @IsOptional()
  @IsDateString({}, { message: 'موعد المتابعة غير صالح' })
  follow_up_at?: string;
}
