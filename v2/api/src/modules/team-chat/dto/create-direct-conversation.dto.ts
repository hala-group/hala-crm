import { IsNotEmpty, IsMongoId } from 'class-validator';

export class CreateDirectConversationDto {
  @IsNotEmpty()
  @IsMongoId()
  target_user_id: string;
}
