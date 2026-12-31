import { Injectable, NotFoundException } from '@nestjs/common';
import { Contains, In, InjectRepository, Repository, Where } from '../../database';
import { SessionUser } from '../session/session.service';
import { OrdersService } from '../orders/orders.service';
import { Payment } from '../orders/entities/payment.entity';
import { SearchPaymentsDto } from './dto/search-payments.dto';
import { UpdatePaymentStatusDto } from './dto/update-payment-status.dto';

@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    private readonly ordersService: OrdersService,
  ) {}

  async search(tenantId: string, searchDto: SearchPaymentsDto, user: SessionUser): Promise<Payment[]> {
    const orderIds = await this.ordersService.visibleIds(tenantId, user);
    const where: Where<Payment> = {
      tenant_id: tenantId,
      order_id: In(searchDto.order_id ? orderIds.filter((id) => id === searchDto.order_id) : orderIds),
    };
    if (searchDto.status) where.status = searchDto.status;
    if (searchDto.query) {
      const matches = Contains(searchDto.query);
      where.or = [{ invoice_number: matches }, { notes: matches }];
    }

    return this.paymentRepository.find({ where, relations: { order: true } });
  }

  async findOne(tenantId: string, id: string, user: SessionUser): Promise<Payment> {
    const payment = await this.paymentRepository.findOne({
      where: { id, tenant_id: tenantId, order_id: In(await this.ordersService.visibleIds(tenantId, user)) },
      relations: { order: true },
    });

    if (!payment) {
      throw new NotFoundException(`Payment with ID ${id} not found`);
    }

    return payment;
  }

  async updateStatus(
    tenantId: string,
    id: string,
    updateDto: UpdatePaymentStatusDto,
    user: SessionUser,
  ): Promise<Payment> {
    const payment = await this.findOne(tenantId, id, user);
    payment.status = updateDto.status;
    return this.paymentRepository.save(payment);
  }
}
