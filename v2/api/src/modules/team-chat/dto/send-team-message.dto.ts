import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, IsMongoId } from 'class-validator';
import { TeamMessageType } from '../entities/team-message.entity';

export class SendTeamMessageDto {
  @IsNotEmpty()
  @IsMongoId()
  conversation_id: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsEnum(TeamMessageType)
  type?: TeamMessageType;

  @IsOptional()
  @IsString()
  attachment_url?: string;

  @IsOptional()
  @IsString()
  attachment_name?: string;

  @IsOptional()
  @IsNumber()
  attachment_size?: number;

  @IsOptional()
  @IsString()
  attachment_mime?: string;
}
