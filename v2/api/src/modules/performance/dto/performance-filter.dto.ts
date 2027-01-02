import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsDateString, IsMongoId } from 'class-validator';

export class PerformanceFilterDto {
  @ApiPropertyOptional({ description: 'Start date for filtering KPIs' })
  @IsDateString()
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End date for filtering KPIs' })
  @IsDateString()
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Filter by specific user (for administrators)' })
  @IsMongoId()
  @IsOptional()
  user_id?: string;
}
