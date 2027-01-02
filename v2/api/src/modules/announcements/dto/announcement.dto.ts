import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { AudienceDto } from '../../../common/audience/audience.dto';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Always the whole announcement, also when it is changed. */
export class AnnouncementDto extends AudienceDto {
  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'عنوان الإعلان مطلوب' })
  @MaxLength(150)
  title: string;

  @ApiProperty()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'نص الإعلان مطلوب' })
  @MaxLength(4000)
  text: string;

  @ApiPropertyOptional({ description: 'Employees are not shown it after this' })
  @IsOptional()
  @IsDateString()
  expires_at?: string | null;
}
