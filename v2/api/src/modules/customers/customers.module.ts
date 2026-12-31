import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { Customer } from './entities/customer.entity';
import { Order } from '../orders/entities/order.entity';
import { CustomersService } from './customers.service';
import { CustomersController } from './customers.controller';
import { GeoModule } from '../geo/geo.module';

@Module({
  imports: [DatabaseModule.forFeature([Customer, Order]), GeoModule],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
