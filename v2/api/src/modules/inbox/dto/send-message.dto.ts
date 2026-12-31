import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsMongoId, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

class ClientMessageDto {
  @ApiPropertyOptional({ description: 'معرف تولده الواجهة لكل رسالة، حتى لا تتكرر إن أُعيد الطلب' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  client_message_id?: string;
}

export class SendMessageDto extends ClientMessageDto {
  @ApiProperty({ example: 'أهلاً بك' })
  @IsString()
  @Matches(/\S/, { message: 'نص الرسالة مطلوب' })
  @MaxLength(10_000, { message: 'نص الرسالة طويل جداً' })
  content: string;
}

export class SendFileDto extends ClientMessageDto {
  @ApiPropertyOptional({ description: 'نص يظهر مع الملف' })
  @IsOptional()
  @IsString()
  @MaxLength(1024, { message: 'النص المرافق للملف طويل جداً' })
  caption?: string;
}

export class StartConversationDto extends SendMessageDto {
  @ApiProperty({ example: '+13135550192' })
  @IsNotEmpty({ message: 'رقم الهاتف مطلوب' })
  @IsString()
  @Matches(/^\D*(\d\D*){8,15}$/, { message: 'رقم الهاتف غير صالح' })
  @MaxLength(40)
  phone_number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(150)
  contact_name?: string;

  @ApiPropertyOptional({ description: 'الرقم الذي تبدأ منه المحادثة' })
  @IsOptional()
  @IsMongoId()
  whatsapp_account_id?: string;
}
