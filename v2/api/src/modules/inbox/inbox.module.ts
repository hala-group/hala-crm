import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { WhatsappEvent, WhatsappLabel, WhatsappLabelChat } from '../whatsapp/entities/whatsapp-engine.entities';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { Conversation } from './entities/conversation.entity';
import { Message } from './entities/message.entity';
import { InboxController } from './inbox.controller';
import { InboxGateway } from './inbox.gateway';
import { InboxService } from './inbox.service';
import { LabelsService } from './labels.service';
import { LiveEventsService } from './live-events.service';

@Module({
  imports: [DatabaseModule.forFeature([Conversation, Message, WhatsappAccount, WhatsappEvent, WhatsappLabel, WhatsappLabelChat]), WhatsappModule],
  controllers: [InboxController],
  providers: [InboxService, InboxGateway, LabelsService, LiveEventsService],
  exports: [InboxGateway, InboxService],
})
export class InboxModule {}
