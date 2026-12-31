import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { Service } from '../domains/entities/service.entity';
import { Lead } from '../leads/entities/lead.entity';
import { Order } from '../orders/entities/order.entity';
import { TenantsModule } from '../tenants/tenants.module';
import { User } from '../users/entities/user.entity';
import { ServiceReportsController } from './service-reports.controller';
import { ServiceReportsService } from './service-reports.service';

@Module({
  imports: [DatabaseModule.forFeature([Lead, Order, Service, User]), AuditLogModule, TenantsModule],
  controllers: [ServiceReportsController],
  providers: [ServiceReportsService],
})
export class ServiceReportsModule {}
