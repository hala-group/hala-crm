import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsMongoId, IsString, IsOptional } from 'class-validator';
import { AuditLogAction } from '../entities/audit-log.entity';

export class CreateAuditLogDto {
  @ApiPropertyOptional({ description: 'ID of the user who performed the action' })
  @IsMongoId()
  @IsOptional()
  user_id?: string;

  @ApiPropertyOptional({ description: 'ID of the domain that the entity belongs to' })
  @IsMongoId()
  @IsOptional()
  domain_id?: string;

  @ApiPropertyOptional({ description: 'Module name (e.g. orders, leads, users, auth, servers)' })
  @IsString()
  @IsOptional()
  module?: string;

  @ApiProperty({ description: 'Action type' })
  @IsNotEmpty()
  action: AuditLogAction | string;

  @ApiProperty({ description: 'Type of entity modified (e.g. Order, Lead, User)' })
  @IsString()
  @IsNotEmpty()
  entity_type: string;

  @ApiPropertyOptional({ description: 'ID of the entity modified' })
  @IsOptional()
  entity_id?: string;

  @ApiPropertyOptional({ description: 'Human-readable entity name or order number' })
  @IsString()
  @IsOptional()
  entity_name?: string;

  @ApiPropertyOptional({ description: 'Arabic description of the action' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ description: 'Previous state as JSON' })
  @IsOptional()
  old_values?: any;

  @ApiPropertyOptional({ description: 'New state as JSON' })
  @IsOptional()
  new_values?: any;

  @ApiPropertyOptional({ description: 'Client IP address' })
  @IsString()
  @IsOptional()
  ip_address?: string;

  @ApiPropertyOptional({ description: 'Client User Agent' })
  @IsString()
  @IsOptional()
  user_agent?: string;
}
