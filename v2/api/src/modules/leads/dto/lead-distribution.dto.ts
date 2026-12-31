import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsEnum, IsInt, IsMongoId, IsNotEmpty, IsObject, IsOptional, IsString, Max,
  MaxLength, Min, ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { QueueStatus } from '../entities/lead-queue-item.entity';

export const BATCH_MAX = 100;

/** Fields that come with a file are text, so lists and objects among them are sent as JSON. */
const Json = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch {
      throw new BadRequestException('بيانات القائمة غير صالحة');
    }
  });

export class DistributionFileDto {
  @ApiPropertyOptional({ description: 'Needed when there are several domains' })
  @IsOptional()
  @IsMongoId()
  domain_id?: string;

  @ApiPropertyOptional({ type: String, description: 'JSON: the column of each field, from 0. Without it only the headers are returned' })
  @IsOptional()
  @Json()
  @IsObject()
  mapping?: Record<string, number>;
}

export class CreateDistributionDto extends PickType(DistributionFileDto, ['domain_id'] as const) {
  @ApiProperty({ description: 'From the review. Sending it again does not store the list twice' })
  @IsMongoId()
  id: string;

  @ApiProperty({ example: 'حملة يناير' })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty({ message: 'اسم القائمة مطلوب' })
  @MaxLength(150, { message: 'اسم القائمة طويل جداً' })
  name: string;

  @ApiProperty({ type: String, description: 'JSON, as in the review' })
  @Json()
  @IsObject()
  mapping: Record<string, number>;

  @ApiProperty({ type: String, description: 'JSON: the employees who take turns' })
  @Json()
  @IsArray()
  @ArrayMinSize(1, { message: 'اختر موظفاً واحداً على الأقل' })
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsMongoId({ each: true })
  user_ids: string[];

  @ApiProperty({ example: 20, minimum: 1, maximum: BATCH_MAX, description: 'How many numbers an employee sees at once' })
  @Type(() => Number)
  @IsInt({ message: 'حجم الدفعة يجب أن يكون رقماً صحيحاً' })
  @Min(1, { message: 'حجم الدفعة يجب أن يكون 1 على الأقل' })
  @Max(BATCH_MAX, { message: `حجم الدفعة لا يتجاوز ${BATCH_MAX}` })
  batch_size: number;
}

export class TransferQueueDto {
  @ApiProperty({ nullable: true, description: 'Whose numbers; null for those of a deleted employee' })
  @ValidateIf((_, value) => value !== null)
  @IsMongoId()
  from_user_id: string | null;

  @ApiProperty()
  @IsMongoId({ message: 'اختر الموظف المستلم' })
  to_user_id: string;
}

export class DistributionListDto extends PickType(PaginationQueryDto, ['page', 'pageSize'] as const) {}

export class DistributionItemsDto extends DistributionListDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId()
  user_id?: string;

  @ApiPropertyOptional({ enum: QueueStatus })
  @IsOptional()
  @IsEnum(QueueStatus)
  status?: QueueStatus;
}
