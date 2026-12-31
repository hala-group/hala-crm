import { IsOptional, IsString, IsBoolean } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class QueryFilesDto {
  @ApiPropertyOptional({ description: 'Filter by target user ID (admin only)' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiPropertyOptional({ description: 'Search by file name' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter only excel files' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  isExcel?: boolean;

  @ApiPropertyOptional({ description: 'Filter by extension (e.g. pdf, xlsx, png)' })
  @IsOptional()
  @IsString()
  extension?: string;
}
