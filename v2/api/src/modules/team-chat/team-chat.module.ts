import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { TeamConversation } from './entities/team-conversation.entity';
import { TeamMessage } from './entities/team-message.entity';
import { User } from '../users/entities/user.entity';
import { UserFile } from '../files/entities/user-file.entity';
import { TeamChatService } from './team-chat.service';
import { TeamChatController } from './team-chat.controller';
import { TeamChatGateway } from './team-chat.gateway';

@Module({
  imports: [
    DatabaseModule.forFeature([TeamConversation, TeamMessage, User, UserFile]),
  ],
  controllers: [TeamChatController],
  providers: [TeamChatService, TeamChatGateway],
  exports: [TeamChatService],
})
export class TeamChatModule {}
