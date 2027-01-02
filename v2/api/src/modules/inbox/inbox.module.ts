import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { Customer } from '../customers/entities/customer.entity';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { Domain } from '../domains/entities/domain.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { User } from '../users/entities/user.entity';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { WhatsappEvent, WhatsappLabel, WhatsappLabelChat } from '../whatsapp/entities/whatsapp-engine.entities';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AssignmentService } from './assignment.service';
import { ConversationMoveService } from './conversation-move.service';
import { Conversation } from './entities/conversation.entity';
import { Message } from './entities/message.entity';
import { InboxController } from './inbox.controller';
import { InboxGateway } from './inbox.gateway';
import { InboxService } from './inbox.service';
import { LabelsService } from './labels.service';
import { LiveEventsService } from './live-events.service';

@Module({
  imports: [
    DatabaseModule.forFeature([
      Conversation, Customer, Domain, DomainMember, Message, Notification, User,
      WhatsappAccount, WhatsappEvent, WhatsappLabel, WhatsappLabelChat,
    ]),
    AuditLogModule, NotificationsModule, WhatsappModule,
  ],
  controllers: [InboxController],
  providers: [InboxService, InboxGateway, AssignmentService, ConversationMoveService, LabelsService, LiveEventsService],
  exports: [InboxGateway, InboxService],
})
export class InboxModule {}
