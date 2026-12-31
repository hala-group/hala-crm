import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsCountry } from '../../../common/validators/is-country';
import { CreateLeadDto } from './create-lead.dto';

export class UpdateLeadDto extends PartialType(OmitType(CreateLeadDto, ['service_ids'])) {
  @ApiPropertyOptional({
    description: 'سبب الإغلاق أو خسارة العميل (في حال تم الإغلاق)',
    example: 'السعر مرتفع مقارنة بالمنافسين',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  close_reason?: string;

  @ApiPropertyOptional({ description: 'اسم العميل' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ description: 'رقم الهاتف' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @ApiPropertyOptional({ description: 'مدينة العميل' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ description: 'دولة العميل: رمزها من حرفين', example: 'TR' })
  @IsOptional()
  @IsCountry()
  country?: string;

  @ApiPropertyOptional({ description: 'الموظف الذي أغلق الطلب' })
  @IsOptional()
  @IsString()
  closed_by?: string;

  @ApiPropertyOptional({ description: 'اسم الموظف المسؤول' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  rep_name?: string;
}
