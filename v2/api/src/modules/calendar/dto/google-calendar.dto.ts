import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class StartGoogleCalendarDto {
  @ApiProperty({ example: 'https://crm.example.com', description: 'Address of the interface that Google sends the user back to' })
  @IsString()
  @MaxLength(200)
  origin: string;
}

export class FinishGoogleCalendarDto {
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
