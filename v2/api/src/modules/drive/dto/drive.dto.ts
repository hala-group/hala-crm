import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsMongoId, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { UserRole } from '../../users/entities/user.entity';
import type { DriveLevel } from '../entities/drive.entities';

export class StartDriveDto {
  @ApiProperty({ example: 'https://crm.example.com', description: 'Address of the interface that Google sends the administrator back to' })
  @IsString()
  @MaxLength(200)
  origin: string;

  @ApiPropertyOptional({ description: 'Also ask to put customers into the contacts of the account' })
  @IsOptional()
  @IsBoolean()
  contacts?: boolean;
}

export class FinishDriveDto {
  @ApiProperty({ description: 'The code that Google added to the address' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  code: string;

  @ApiProperty({ description: 'The state that Google sent back unchanged' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  state: string;
}

export class ListDriveDto {
  @ApiPropertyOptional({ description: 'The folder to look into. Without it: the folders at which the user starts' })
  @IsOptional()
  @IsMongoId()
  folder_id?: string;

  @ApiPropertyOptional({ description: 'Look for a name in all folders that the user may see' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export class CreateDriveFolderDto {
  @ApiProperty()
  @IsMongoId()
  parent_id: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/, { message: 'الاسم مطلوب' })
  @MaxLength(255)
  name: string;
}

export class UploadToDriveDto {
  @ApiProperty({ description: 'The folder' })
  @IsMongoId()
  parent_id: string;
}

export class ReplaceDriveFileDto {
  @ApiProperty({ description: '`modified_at` of the version that the user saw. Refused when the file changed since' })
  @IsDateString()
  modified_at: string;
}

export class ChangeDriveItemDto {
  @ApiPropertyOptional()
  @ValidateIf(({ name, parent_id }) => name !== undefined || parent_id === undefined)
  @IsString()
  @Matches(/\S/, { message: 'الاسم مطلوب' })
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ description: 'The folder to move it to' })
  @ValidateIf(({ parent_id }) => parent_id !== undefined)
  @IsMongoId()
  parent_id?: string;
}

export class DriveGrantDto {
  @ApiPropertyOptional({ description: 'The employee. Either this or `role`' })
  @ValidateIf(({ role }) => role === undefined)
  @IsMongoId()
  user_id?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @ValidateIf(({ user_id }) => user_id === undefined)
  @IsIn(Object.values(UserRole).filter((role) => role !== UserRole.ADMIN))
  role?: UserRole;

  @ApiProperty({ enum: ['view', 'edit', 'manage'] })
  @IsIn(['view', 'edit', 'manage'])
  level: DriveLevel;
}

export class SetDriveAccessDto {
  @ApiProperty({ description: 'Take the access of the folder above instead of an own one' })
  @IsBoolean()
  is_inherited: boolean;

  @ApiProperty({ type: [DriveGrantDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DriveGrantDto)
  grants: DriveGrantDto[];
}
