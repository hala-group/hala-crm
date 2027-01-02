import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { EmailMailbox } from '../emails/entities/email.entities';
import { Conversation } from '../inbox/entities/conversation.entity';
import { User } from '../users/entities/user.entity';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { DomainsController } from './domains.controller';
import { DomainsService } from './domains.service';
import { DomainMember } from './entities/domain-member.entity';
import { Domain } from './entities/domain.entity';
import { Service } from './entities/service.entity';

@Global()
@Module({
  imports: [
    DatabaseModule.forFeature([Domain, Service, DomainMember, WhatsappAccount, Conversation, User, EmailMailbox]),
    AuditLogModule,
  ],
  controllers: [DomainsController],
  providers: [DomainsService],
  exports: [DomainsService],
})
export class DomainsModule {}
