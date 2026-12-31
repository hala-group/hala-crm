import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { PerformanceService } from './performance.service';
import { PerformanceController } from './performance.controller';
import { Order } from '../orders/entities/order.entity';
import { Lead } from '../leads/entities/lead.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User } from '../users/entities/user.entity';

@Module({
  imports: [DatabaseModule.forFeature([Order, Lead, User, Tenant])],
  controllers: [PerformanceController],
  providers: [PerformanceService],
  exports: [PerformanceService],
})
export class PerformanceModule {}
