import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsMongoId } from 'class-validator';

export class DashboardFilterDto {
  @ApiPropertyOptional({ description: 'Filter dashboard by a specific user (for administrators)' })
  @IsMongoId()
  @IsOptional()
  user_id?: string;
}
