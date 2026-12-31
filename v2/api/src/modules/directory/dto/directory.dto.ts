import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, IntersectionType, PickType } from '@nestjs/swagger';
import { ClassConstructor, plainToInstance, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsEnum, IsInt, IsMongoId, IsObject, IsOptional, IsString, Matches, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { DirectoryKind } from '../entities/directory-record.entity';

/** Fields that come with a file are text, so lists and objects among them are sent as JSON. */
const Json = (type?: ClassConstructor<object>) =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    try {
      const parsed = JSON.parse(value);
      return type ? plainToInstance(type, parsed) : parsed;
    } catch {
      throw new BadRequestException('بيانات الاستيراد غير صالحة');
    }
  });

export class DirectoryFilterDto {
  @ApiProperty({ enum: DirectoryKind })
  @IsEnum(DirectoryKind)
  kind: DirectoryKind;

  @ApiPropertyOptional({ description: 'One domain only' })
  @IsOptional()
  @IsMongoId()
  domain_id?: string;

  @ApiPropertyOptional({ description: 'Part of the name, number, e-mail, or of the sector or service' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @ApiPropertyOptional({ description: '"me", "unassigned" or the ID of an employee' })
  @IsOptional()
  @Matches(/^(me|unassigned|[0-9a-f]{24})$/i)
  owner?: string;
}

export class DirectorySearchDto extends IntersectionType(
  DirectoryFilterDto,
  PickType(PaginationQueryDto, ['page', 'pageSize'] as const),
) {}

/** The records with these IDs or, without IDs, all that match the filter. */
export class DirectorySelectionDto extends DirectoryFilterDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsMongoId({ each: true })
  ids?: string[];

  @ApiProperty({ description: 'How many the user saw. Nothing happens when there are more or fewer by now' })
  @IsInt()
  @Min(1)
  expected_count: number;
}

export class DirectoryAssignDto extends DirectorySelectionDto {
  @ApiProperty({ type: [String], description: 'Takes turns when there are several; empty takes the owner away' })
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsMongoId({ each: true })
  owner_ids: string[];
}

export class ImportFileDto {
  @ApiProperty({ enum: DirectoryKind })
  @IsEnum(DirectoryKind)
  kind: DirectoryKind;

  @ApiPropertyOptional({ description: 'Needed when the user works in several domains' })
  @IsOptional()
  @IsMongoId()
  domain_id?: string;

  @ApiPropertyOptional({ type: String, description: 'JSON: the column of each field, from 0. Without it only the headers are returned' })
  @IsOptional()
  @Json()
  @IsObject()
  mapping?: Record<string, number>;
}

export enum ImportAction {
  CREATE = 'create',
  UPDATE = 'update',
  IGNORE = 'ignore',
}

export class ImportDecisionDto {
  @ApiProperty({ description: 'Number of the row in the file' })
  @IsInt()
  row: number;

  @ApiProperty({ enum: ImportAction })
  @IsEnum(ImportAction)
  action: ImportAction;

  @ApiPropertyOptional({ description: 'The stored record to update' })
  @IsOptional()
  @IsMongoId()
  record_id?: string;
}

export class ImportCommitDto extends PickType(ImportFileDto, ['kind', 'domain_id'] as const) {
  @ApiProperty({ type: String, description: 'JSON, as in the review' })
  @Json()
  @IsObject()
  mapping: Record<string, number>;

  @ApiProperty({ description: 'From the review' })
  @IsMongoId()
  import_id: string;

  @ApiProperty({ description: 'From the review; refused when the comparison gives another result by now' })
  @IsString()
  @MaxLength(64)
  review: string;

  @ApiProperty({ type: String, description: 'JSON: one decision for each row' })
  @Json(ImportDecisionDto)
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ImportDecisionDto)
  decisions: ImportDecisionDto[];

  @ApiProperty({ type: String, description: 'JSON: the employees who take turns' })
  @Json()
  @IsArray()
  @ArrayMinSize(1, { message: 'اختر موظفاً واحداً على الأقل' })
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsMongoId({ each: true })
  owner_ids: string[];

  @ApiPropertyOptional({ description: 'Gives the employees only the records of this country' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;
}
