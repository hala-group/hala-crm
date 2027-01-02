import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { Customer } from '../customers/entities/customer.entity';
import { User } from '../users/entities/user.entity';
import { EmailsController, MailboxesController } from './emails.controller';
import { EmailsService } from './emails.service';
import { EmailMailbox, EmailMessage } from './entities/email.entities';
import { MailboxesService } from './mailboxes.service';

@Module({
  imports: [DatabaseModule.forFeature([Customer, EmailMailbox, EmailMessage, User]), AuditLogModule],
  controllers: [EmailsController, MailboxesController],
  providers: [EmailsService, MailboxesService],
})
export class EmailsModule {}
