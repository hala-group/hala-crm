import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class QueryAttendanceDto {
  @ApiPropertyOptional({ description: 'Start date YYYY-MM-DD' })
  @IsString()
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End date YYYY-MM-DD' })
  @IsString()
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Filter by user ID' })
  @IsString()
  @IsOptional()
  userId?: string;

  @ApiPropertyOptional({ description: 'Filter by supervisor ID' })
  @IsString()
  @IsOptional()
  supervisorId?: string;

  @ApiPropertyOptional({ description: 'Filter by status (on_time, late, absent, non_company_device, out_of_shift)' })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional({ description: 'Exclude admin and test accounts (default true)' })
  @IsString()
  @IsOptional()
  excludeAdminsAndTest?: string;
}

export class HeartbeatDto {
  @ApiPropertyOptional({ description: 'Device ID of the active client' })
  @IsString()
  @IsOptional()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Whether the user did something in the CRM since the last call', default: true })
  @IsBoolean()
  @IsOptional()
  active?: boolean;
}
