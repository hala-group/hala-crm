import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsMongoId, IsString, IsBoolean } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class SearchAuditLogsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search keyword across description, entity_name, user name, and IP' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by user (actor) ID' })
  @IsMongoId()
  @IsOptional()
  user_id?: string;

  @ApiPropertyOptional({ description: 'Filter by module (orders, leads, users, auth, servers, offers, settings)' })
  @IsString()
  @IsOptional()
  module?: string;

  @ApiPropertyOptional({ description: 'Filter by action type' })
  @IsString()
  @IsOptional()
  action?: string;

  @ApiPropertyOptional({ description: 'Filter by entity type (e.g. Order, Lead, User)' })
  @IsString()
  @IsOptional()
  entity_type?: string;

  @ApiPropertyOptional({ description: 'Filter by entity ID' })
  @IsOptional()
  entity_id?: string;

  @ApiPropertyOptional({ description: 'Filter from date (ISO string)' })
  @IsString()
  @IsOptional()
  from_date?: string;

  @ApiPropertyOptional({ description: 'Filter to date (ISO string)' })
  @IsString()
  @IsOptional()
  to_date?: string;

  @ApiPropertyOptional({ description: 'Include routine login events in general search' })
  @IsBoolean()
  @IsOptional()
  include_logins?: boolean;

  @ApiPropertyOptional({ description: 'Filter sensitive security operations only' })
  @IsBoolean()
  @IsOptional()
  sensitive_only?: boolean;
}
