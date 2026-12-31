import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { OrdersController } from '../src/modules/orders/orders.controller';
import { OrdersService } from '../src/modules/orders/orders.service';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';

describe('order edit and invoice endpoints', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const orderId = '22222222-2222-4222-8222-222222222222';
  let app: INestApplication;
  const service = {
    update: vi.fn(async () => ({ id: orderId, price: 100 })),
    getInvoicePdf: vi.fn(async () => Buffer.from('%PDF-test')),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [{ provide: OrdersService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: { switchToHttp: () => { getRequest: () => { user?: object } } }) => {
          context.switchToHttp().getRequest().user = {
            id: '33333333-3333-4333-8333-333333333333',
            tenantId,
            role: 'admin',
          };
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => app.close());

  it('serves the generated invoice PDF without changing the order', async () => {
    const response = await request(app.getHttpServer()).get(`/orders/${orderId}/invoice`).expect(200);
    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.body.toString()).toBe('%PDF-test');
    expect(service.getInvoicePdf).toHaveBeenCalledWith(tenantId, orderId, expect.anything());
  });

  it('passes the edit through tenant-scoped service logic', async () => {
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}`)
      .send({ price: 100 })
      .expect(200);
    expect(service.update).toHaveBeenCalledWith(tenantId, orderId, { price: 100 }, expect.anything());
  });
});
