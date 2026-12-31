import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { User } from './entities/user.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadQueueItem } from '../leads/entities/lead-queue-item.entity';
import { Order } from '../orders/entities/order.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { AuditLog } from '../audit-log/entities/audit-log.entity';
import { AuditLogModule } from '../audit-log/audit-log.module';

@Module({
  imports: [
    DatabaseModule.forFeature([User, Lead, LeadQueueItem, Order, Notification, AuditLog]),
    AuditLogModule,
  ],
  providers: [UsersService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
