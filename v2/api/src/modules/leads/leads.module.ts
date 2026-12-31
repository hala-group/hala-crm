import { forwardRef, Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { Lead } from './entities/lead.entity';
import { LeadNote } from './entities/lead-note.entity';
import { LeadInterest } from './entities/lead-interest.entity';
import { User } from '../users/entities/user.entity';
import { Customer } from '../customers/entities/customer.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { Conversation } from '../inbox/entities/conversation.entity';
import { Service } from '../domains/entities/service.entity';
import { LeadContactsService } from './lead-contacts.service';
import { LeadInterestsService } from './lead-interests.service';
import { LeadsService } from './leads.service';
import { LeadsController } from './leads.controller';
import { CustomersModule } from '../customers/customers.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { GeoModule } from '../geo/geo.module';
import { InboxModule } from '../inbox/inbox.module';
import { Domain } from '../domains/entities/domain.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { Tenant } from '../tenants/entities/tenant.entity';
import { LeadDistribution } from './entities/lead-distribution.entity';
import { LeadQueueItem } from './entities/lead-queue-item.entity';
import { LeadDistributionsController } from './lead-distributions.controller';
import { LeadDistributionsService } from './lead-distributions.service';
import { LeadQueueService } from './lead-queue.service';

@Module({
  imports: [
    DatabaseModule.forFeature([
      Lead, LeadNote, LeadInterest, LeadDistribution, LeadQueueItem, User, Customer, Notification, Conversation, Service, Domain, Tenant,
    ]),
    CustomersModule,
    AuditLogModule,
    GeoModule,
    NotificationsModule,
    forwardRef(() => InboxModule),
  ],
  controllers: [LeadsController, LeadDistributionsController],
  providers: [LeadsService, LeadContactsService, LeadInterestsService, LeadQueueService, LeadDistributionsService],
  exports: [LeadsService],
})
export class LeadsModule {}
