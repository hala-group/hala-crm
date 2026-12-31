import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';

export class AddExtraItemDto {
  @ApiPropertyOptional({ description: 'معرف البند عند تعديل طلب' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  id?: string;

  @ApiProperty({ description: 'وصف البند' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title: string;

  @ApiProperty({ description: 'المبلغ بعملة الطلب. السالب خصم' })
  @IsNumber({ maxDecimalPlaces: 2 })
  amount: number;

  @ApiPropertyOptional({ description: 'النوع (fee, discount, other)' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @ApiPropertyOptional({ description: 'ملاحظات' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
