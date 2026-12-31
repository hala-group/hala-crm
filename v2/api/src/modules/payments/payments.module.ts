import { OrdersModule } from '../orders/orders.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { Payment } from '../orders/entities/payment.entity';

@Module({
  imports: [DatabaseModule.forFeature([Payment]), OrdersModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
