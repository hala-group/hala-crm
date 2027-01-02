import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength, ValidateIf } from 'class-validator';
import { AudienceDto } from '../../../common/audience/audience.dto';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class PasswordDetailsDto extends AudienceDto {
  @ApiProperty({ example: 'حساب انستجرام' })
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'الاسم مطلوب' })
  @MaxLength(150)
  name: string;

  @ApiPropertyOptional()
  @Transform(trimmed)
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: 'الرابط غير صحيح' })
  @MaxLength(500)
  url?: string | null;

  @ApiPropertyOptional({ description: 'User name, email or phone number of the sign-in' })
  @Transform(trimmed)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  username?: string | null;
}

export class CreatePasswordDto extends PasswordDetailsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'كلمة المرور مطلوبة' })
  @MaxLength(500)
  password: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UpdatePasswordDto extends PasswordDetailsDto {
  @ApiPropertyOptional({ description: 'Left out: stays as it is' })
  @ValidateIf(({ password }) => password !== undefined)
  @IsString()
  @IsNotEmpty({ message: 'كلمة المرور مطلوبة' })
  @MaxLength(500)
  password?: string;

  @ApiPropertyOptional({ description: 'Left out: stay as they are. Null: removed' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}
