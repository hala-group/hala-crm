import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { Customer } from '../customers/entities/customer.entity';
import { Conversation } from '../inbox/entities/conversation.entity';
import { ConversationOpener } from './conversation-opener.service';
import { WhatsappAccount } from './entities/whatsapp-account.entity';
import {
  WhatsappAuthKey, WhatsappEngineHeartbeat, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
} from './entities/whatsapp-engine.entities';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';

@Module({
  imports: [
    // The keys, labels and leases are listed so that they are deleted with their number.
    DatabaseModule.forFeature([
      Conversation, Customer, WhatsappAccount, WhatsappAuthKey, WhatsappEngineHeartbeat, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
    ]),
    AuditLogModule,
  ],
  controllers: [WhatsappController],
  providers: [ConversationOpener, WhatsappService],
  exports: [ConversationOpener, WhatsappService],
})
export class WhatsappModule {}
