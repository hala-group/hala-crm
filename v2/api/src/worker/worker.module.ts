import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import databaseConfig from '../config/database.config';
import { DatabaseModule } from '../database';
import { Customer } from '../modules/customers/entities/customer.entity';
import { EmailMailbox, EmailMessage } from '../modules/emails/entities/email.entities';
import { Conversation } from '../modules/inbox/entities/conversation.entity';
import { Message } from '../modules/inbox/entities/message.entity';
import { ConversationOpener } from '../modules/whatsapp/conversation-opener.service';
import { WhatsappAccount } from '../modules/whatsapp/entities/whatsapp-account.entity';
import {
  WhatsappAuthKey, WhatsappEngineHeartbeat, WhatsappEvent, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
} from '../modules/whatsapp/entities/whatsapp-engine.entities';
import { EmailRepliesService } from './email/email-replies.service';
import { EmailSyncService } from './email/email-sync.service';
import { MailTransport } from '../modules/emails/mail-transport';
import { EngineService } from './engine.service';
import { EngineEvents } from './events.service';
import { InboundService } from './inbound.service';
import { LabelsService } from './labels.service';
import { LeaseService } from './lease.service';
import { OutboundService } from './outbound.service';
import { AuthStateStore } from './providers/baileys/auth-state.store';
import { BaileysProvider } from './providers/baileys/baileys.provider';
import { WHATSAPP_PROVIDER } from './providers/whatsapp-provider';
import { SessionManager } from './session-manager.service';

/** The WhatsApp engine: a program of its own, because restarting the API must not disconnect the numbers. */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [databaseConfig] }),
    DatabaseModule.forRoot(),
    DatabaseModule.forFeature([
      Conversation, Customer, EmailMailbox, EmailMessage, Message, WhatsappAccount, WhatsappAuthKey, WhatsappEngineHeartbeat,
      WhatsappEvent, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
    ]),
  ],
  providers: [
    AuthStateStore,
    ConversationOpener,
    EmailRepliesService,
    EmailSyncService,
    EngineEvents,
    EngineService,
    InboundService,
    LabelsService,
    LeaseService,
    MailTransport,
    OutboundService,
    SessionManager,
    { provide: WHATSAPP_PROVIDER, useClass: BaileysProvider },
  ],
})
export class WorkerModule {}
