import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RenameFileDto {
  @ApiProperty({ description: 'New display name for the file' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  displayName: string;
}
