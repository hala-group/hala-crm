import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { CustomersModule } from '../customers/customers.module';
import { Customer } from '../customers/entities/customer.entity';
import { Service } from '../domains/entities/service.entity';
import { LeadInterest } from '../leads/entities/lead-interest.entity';
import { Lead } from '../leads/entities/lead.entity';
import { MailModule } from '../mail/mail.module';
import { Notification } from '../notifications/entities/notification.entity';
import { PdfModule } from '../pdf/pdf.module';
import { TenantsModule } from '../tenants/tenants.module';
import { User } from '../users/entities/user.entity';
import { OrderItem } from './entities/order-item.entity';
import { Order } from './entities/order.entity';
import { Payment } from './entities/payment.entity';
import { OrderItemsService } from './order-items.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [
    DatabaseModule.forFeature([Order, OrderItem, Payment, Customer, Lead, LeadInterest, Service, Notification, User]),
    CustomersModule,
    TenantsModule,
    PdfModule,
    MailModule,
    AuditLogModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService, OrderItemsService],
  exports: [OrdersService],
})
export class OrdersModule {}
