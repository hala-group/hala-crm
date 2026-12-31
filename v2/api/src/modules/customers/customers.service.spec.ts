import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '../../database';
import { NotFoundException } from '@nestjs/common';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CustomersService } from './customers.service';
import { Customer } from './entities/customer.entity';
import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { Order } from '../orders/entities/order.entity';

describe('CustomersService', () => {
  let service: CustomersService;
  let mockRepo: any;

  const mockTenantId = 'tenant-123-uuid';
  const otherTenantId = 'tenant-other-uuid';

  const sampleCustomer: Partial<Customer> = {
    id: 'customer-1-uuid',
    tenant_id: mockTenantId,
    name: 'طارق منصور',
    phone: '+201001234567',
    email: 'tariq@example.com',
    city: 'القاهرة',
    country: 'EG',
    address: '15 شارع التحرير',
    lat: 42.3223,
    lng: -83.1763,
    source: 'referral',
  };

  beforeEach(async () => {
    mockRepo = {
      create: vi.fn().mockImplementation((dto) => dto),
      save: vi.fn().mockImplementation((entity) => Promise.resolve({ id: 'new-id', ...entity })),
      findOne: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      createQueryBuilder: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CustomersService,
        {
          provide: getRepositoryToken(Customer),
          useValue: mockRepo,
        },
      ],
    }).compile();

    service = module.get<CustomersService>(CustomersService);
  });

  describe('create', () => {
    it('should inject tenant_id and save the customer', async () => {
      const createDto = {
        name: 'طارق منصور',
        phone: '+201001234567',
        city: 'Dearborn',
      };

      const result = await service.create(mockTenantId, createDto as any);

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ...createDto,
          tenant_id: mockTenantId,
        }),
      );
      expect(mockRepo.save).toHaveBeenCalled();
      expect(result).toHaveProperty('id', 'new-id');
      expect(result.tenant_id).toBe(mockTenantId);
    });
  });

  describe('findOne', () => {
    it('should return customer when matching id and tenant_id', async () => {
      mockRepo.findOne.mockResolvedValue(sampleCustomer);

      const result = await service.findOne(mockTenantId, 'customer-1-uuid');

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'customer-1-uuid', tenant_id: mockTenantId },
      });
      expect(result).toEqual(sampleCustomer);
    });

    it('should throw NotFoundException if customer not found in tenant', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findOne(otherTenantId, 'customer-1-uuid'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('on a real database', () => {
    let db: TestDatabase;
    beforeAll(async () => {
      db = await openTestDatabase();
    });
    afterAll(() => db?.close());

    it('filters, sorts, pages and searches inside one company', async () => {
      const onDatabase = new CustomersService(db.repository(Customer), db.repository(Order));
      const [a, b] = [await db.tenant(), await db.tenant()];
      await db.customer(a.id, { name: 'Basem', city: 'Warren', source: 'referral' });
      await db.customer(a.id, { name: 'Ahmad', city: 'Warren', phone: '+201001234567' });
      const mapped = await db.customer(a.id, { name: 'Ziad', city: 'Dearborn', lat: 42.3, lng: -83.1 });
      await db.customer(b.id, { name: 'Foreign Ahmad', city: 'Warren' });

      const page = await onDatabase.findAll(a.id, {
        city: 'Warren', sortBy: 'name', sortOrder: 'ASC', page: 1, pageSize: 1,
      } as any);
      expect(page.data.map((item) => item.name)).toEqual(['Ahmad']);
      expect(page.meta).toEqual({ total: 2, page: 1, pageSize: 1, totalPages: 2 });
      const search = async (query: string) =>
        (await onDatabase.search(a.id, { query } as any)).map((item) => item.name);
      expect(await search('ahm')).toEqual(['Ahmad']);
      expect(await search('+20100123456')).toEqual(['Ahmad']);

      await db.order(a.id, mapped.id, { order_number: 'Old', created_at: new Date(1) });
      await db.order(a.id, mapped.id, { order_number: 'New' });
      const pins = await onDatabase.getMapPins(a.id);
      expect(pins).toHaveLength(1);
      expect(JSON.stringify(pins)).toContain('New');
    });
  });
});
