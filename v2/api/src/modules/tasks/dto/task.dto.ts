import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsISO8601, IsMongoId, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { NOTES_MAX, TASK_COLORS, type TaskColor, TITLE_MAX } from '../entities/task.entity';

const trimmed = () => Transform(({ value }) => (typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : value));

export class CreateTaskDto {
  @ApiProperty({ example: 'إرسال العرض' })
  @trimmed()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX)
  title: string;

  @ApiPropertyOptional({ nullable: true })
  @trimmed()
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(NOTES_MAX)
  notes?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'A time, or a date such as 2027-01-15 for a whole day' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true })
  due_at?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'After `due_at`. Left out while `due_at` changes, it moves along. A whole day has none' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsISO8601({ strict: true })
  ends_at?: string | null;

  @ApiPropertyOptional({ nullable: true, enum: TASK_COLORS })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsIn(TASK_COLORS)
  color?: TaskColor | null;

  @ApiPropertyOptional({ description: 'The task belongs to the date of `due_at` and to no time' })
  @IsOptional()
  @IsBoolean()
  is_all_day?: boolean;

  @ApiPropertyOptional({ description: 'The employee; the signed-in user when left out' })
  @IsOptional()
  @IsMongoId()
  user_id?: string;
}

export class UpdateTaskDto extends PartialType(CreateTaskDto, { skipNullProperties: false }) {
  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  is_done?: boolean;
}

export class TaskListDto {
  @ApiPropertyOptional({ enum: ['mine', 'given'], default: 'mine', description: '`given`: tasks that the user gave to others' })
  @IsOptional()
  @IsIn(['mine', 'given'])
  view: 'mine' | 'given' = 'mine';

  @ApiPropertyOptional({ enum: ['open', 'done'], default: 'open', description: 'Of the done ones, the last 100' })
  @IsOptional()
  @IsIn(['open', 'done'])
  status: 'open' | 'done' = 'open';
}
