import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsMongoId, IsOptional } from 'class-validator';

export class MoveConversationsDto {
  @ApiPropertyOptional({ description: 'المجال الذي تُنقل منه المحادثات. إن تُرك تُنقل من كل المجالات السابقة' })
  @IsOptional()
  @IsMongoId({ message: 'معرف المجال غير صالح' })
  from_domain_id?: string;
}

export class MovedConversationsDto {
  @ApiProperty({ description: 'عدد المحادثات التي نُقلت' })
  moved: number;
}
