import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';
import { Order } from '../orders/entities/order.entity';
import { Lead } from '../leads/entities/lead.entity';
import { TenantsModule } from '../tenants/tenants.module';
import { PerformanceModule } from '../performance/performance.module';

@Module({
  imports: [
    DatabaseModule.forFeature([Order, Lead]),
    TenantsModule,
    PerformanceModule, // Import PerformanceModule to use its service
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
