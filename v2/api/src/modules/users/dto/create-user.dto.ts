import { IsString, IsEmail, IsNotEmpty, IsOptional, IsEnum, IsBoolean, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../entities/user.entity';
import { WorkingHoursDto } from './working-hours.dto';

export class CreateUserDto {
  @ApiProperty({ description: 'The full name of the user' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ description: 'The email address' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({ description: 'The user password', minLength: 6 })
  @IsString()
  @MinLength(6)
  @IsNotEmpty()
  password: string;

  @ApiProperty({ enum: UserRole, description: 'The role of the user' })
  @IsEnum(UserRole)
  @IsNotEmpty()
  role: UserRole;

  @ApiPropertyOptional({ description: 'The phone number' })
  @IsString()
  @IsOptional()
  phone?: string;

  @ApiPropertyOptional({ description: 'Direct supervisor user ID for sales reps' })
  @IsString()
  @IsOptional()
  supervisor_id?: string;

  @ApiPropertyOptional({ description: 'Exclude test/sandbox account from reports' })
  @IsBoolean()
  @IsOptional()
  is_test_account?: boolean;

  @ApiPropertyOptional({ type: WorkingHoursDto, nullable: true, description: 'Own working days and hours; null for those of the company' })
  @ValidateNested()
  @Type(() => WorkingHoursDto)
  @IsOptional()
  working_hours?: WorkingHoursDto | null;
}
