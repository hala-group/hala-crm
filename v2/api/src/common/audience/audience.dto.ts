import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsMongoId, IsOptional } from 'class-validator';
import { UserRole } from '../../modules/users/entities/user.entity';

export class AudienceDto {
  @ApiPropertyOptional({ description: 'All employees. The lists below are then ignored' })
  @IsOptional()
  @IsBoolean()
  everyone?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsMongoId({ each: true })
  user_ids?: string[];

  @ApiPropertyOptional({ enum: UserRole, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(UserRole, { each: true })
  roles?: UserRole[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsMongoId({ each: true })
  domain_ids?: string[];
}
