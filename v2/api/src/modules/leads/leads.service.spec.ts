import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '../../database';
import { NotFoundException } from '@nestjs/common';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LeadsService } from './leads.service';
import { LeadQueueService } from './lead-queue.service';
import { LeadInterestsService } from './lead-interests.service';
import { Lead, LeadPriority, LeadStage } from './entities/lead.entity';
import { LeadNote, LeadNoteType } from './entities/lead-note.entity';
import { LeadInterest } from './entities/lead-interest.entity';
import { Service } from '../domains/entities/service.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { Order } from '../orders/entities/order.entity';
import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { Customer } from '../customers/entities/customer.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { Tenant } from '../tenants/entities/tenant.entity';
import { GeoService } from '../geo/geo.service';
import { DomainsService } from '../domains/domains.service';
import { InboxGateway } from '../inbox/inbox.gateway';
import { CustomersService } from '../customers/customers.service';

describe('LeadsService', () => {
  let service: LeadsService;
  let mockLeadRepo: any;
  let mockNoteRepo: any;
  let mockCustomersService: any;

  const mockTenantId = 'tenant-123-uuid';
  const otherTenantId = 'tenant-other-uuid';
  const mockCustomerId = 'customer-1-uuid';
  const mockUserId = 'user-1-uuid';

  const sampleLead: Partial<Lead> = {
    id: 'lead-1-uuid',
    tenant_id: mockTenantId,
    customer_id: mockCustomerId,
    assigned_to: mockUserId,
    stage: LeadStage.INTERESTED,
    priority: LeadPriority.HIGH,
    source: 'إعلان فيسبوك',
    estimated_value: 150.0,
    notes: [],
  };

  beforeEach(async () => {
    mockLeadRepo = {
      create: vi.fn().mockImplementation((dto) => dto),
      save: vi.fn().mockImplementation((entity) =>
        Promise.resolve({ id: entity.id || 'new-lead-id', ...entity }),
      ),
      findOne: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      transaction: vi.fn((work: () => unknown) => work()),
    };

    mockNoteRepo = {
      create: vi.fn().mockImplementation((dto) => dto),
      save: vi.fn().mockImplementation((entity) =>
        Promise.resolve({ id: 'new-note-id', ...entity }),
      ),
      find: vi.fn(),
    };

    mockCustomersService = {
      findOne: vi.fn().mockResolvedValue({ id: mockCustomerId, tenant_id: mockTenantId, domain_ids: ['domain-1'] }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeadsService,
        ...[Notification, User, Customer].map((entity) => ({
          provide: getRepositoryToken(entity),
          useValue: { findOne: vi.fn(), find: vi.fn(async () => []), create: vi.fn(), save: vi.fn() },
        })),
        { provide: AuditLogService, useValue: { log: vi.fn(async () => undefined) } },
        { provide: GeoService, useValue: {} },
        { provide: DomainsService, useValue: { forNewRecord: vi.fn(async () => 'domain-1'), assertMember: vi.fn(async () => undefined), membersAmong: vi.fn(async () => new Set()) } },
        { provide: LeadInterestsService, useValue: { choose: vi.fn(async () => []), set: vi.fn(), hasAny: vi.fn(async () => false) } },
        { provide: LeadQueueService, useValue: { assertMayLeave: vi.fn() } },
        { provide: InboxGateway, useValue: { emitLeadReminder: vi.fn() } },
        {
          provide: getRepositoryToken(Lead),
          useValue: mockLeadRepo,
        },
        {
          provide: getRepositoryToken(LeadNote),
          useValue: mockNoteRepo,
        },
        {
          provide: CustomersService,
          useValue: mockCustomersService,
        },
      ],
    }).compile();

    service = module.get<LeadsService>(LeadsService);
  });

  describe('create', () => {
    it('should verify customer tenant isolation, save lead, and create initial note if provided', async () => {
      mockLeadRepo.findOne.mockResolvedValue({ ...sampleLead, id: 'new-lead-id' });

      const createDto = {
        customer_id: mockCustomerId,
        assigned_to: mockUserId,
        stage: LeadStage.INTERESTED,
        priority: LeadPriority.HIGH,
        source: 'إعلان فيسبوك',
        estimated_value: 150.0,
        notes: 'ملاحظة أولية',
      };

      const result = await service.create(mockTenantId, createDto as any, mockUserId);

      expect(mockCustomersService.findOne).toHaveBeenCalledWith(mockTenantId, mockCustomerId);
      expect(mockLeadRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          tenant_id: mockTenantId,
          customer_id: mockCustomerId,
          stage: LeadStage.INTERESTED,
        }),
      );
      expect(mockNoteRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          tenant_id: mockTenantId,
          type: LeadNoteType.GENERAL,
          content: 'ملاحظة أولية',
        }),
      );
      expect(mockNoteRepo.save).toHaveBeenCalled();
      expect(result).toHaveProperty('id', 'new-lead-id');
    });
  });

  describe('findOne', () => {
    it('should return lead with relations when found within tenant', async () => {
      mockLeadRepo.findOne.mockResolvedValue(sampleLead);

      const result = await service.findOne(mockTenantId, 'lead-1-uuid');

      expect(mockLeadRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'lead-1-uuid', tenant_id: mockTenantId },
        relations: {
          interests: { service: true },
          customer: true,
          assignedTo: true,
          closedByUser: true,
          notes: {
            author: true,
          },
        },
        order: { notes: { created_at: 'ASC' } },
      });
      expect(result).toEqual(sampleLead);
    });

    it('should throw NotFoundException if lead not found in tenant', async () => {
      mockLeadRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findOne(otherTenantId, 'lead-1-uuid'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('changeStage', () => {
    it('should update stage and add the written comment to the timeline', async () => {
      const existingLead = { ...sampleLead, stage: LeadStage.NEW };
      mockLeadRepo.findOne
        .mockResolvedValueOnce(existingLead)
        .mockResolvedValueOnce({ ...existingLead, stage: LeadStage.NEGOTIATION });

      const changeStageDto = {
        stage: LeadStage.NEGOTIATION,
        note: 'تم التواصل والاتفاق على السعر',
      };

      const result = await service.changeStage(
        mockTenantId,
        'lead-1-uuid',
        changeStageDto,
        mockUserId,
      );

      expect(mockLeadRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: LeadStage.NEGOTIATION,
        }),
      );
      expect(mockNoteRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          tenant_id: mockTenantId,
          type: LeadNoteType.GENERAL,
          content: changeStageDto.note,
          author_id: mockUserId,
        }),
      );
      expect(mockNoteRepo.save).toHaveBeenCalled();
      expect(result.stage).toBe(LeadStage.NEGOTIATION);
    });
  });

  describe('addNote', () => {
    it('should create and save a new timeline note', async () => {
      mockLeadRepo.findOne.mockResolvedValue(sampleLead);

      const noteDto = {
        type: LeadNoteType.CALL,
        content: 'مكالمة هاتفية مع العميل',
      };

      await service.addNote(mockTenantId, 'lead-1-uuid', noteDto, mockUserId);

      expect(mockNoteRepo.create).toHaveBeenCalledWith({
        tenant_id: mockTenantId,
        lead_id: 'lead-1-uuid',
        author_id: mockUserId,
        type: LeadNoteType.CALL,
        content: 'مكالمة هاتفية مع العميل',
      });
      expect(mockNoteRepo.save).toHaveBeenCalled();
    });
  });
});

describe('lead lists on a real database', () => {
  let db: TestDatabase;
  let service: LeadsService;
  let tenantId: string;
  const emitLeadReminder = vi.fn();

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new LeadsService(
      db.repository(Lead),
      db.repository(LeadNote),
      db.repository(Notification),
      db.repository(User),
      db.repository(Customer),
      new CustomersService(db.repository(Customer), db.repository(Order)),
      { log: vi.fn(async () => null) } as unknown as AuditLogService,
      new GeoService(db.repository(Tenant)),
      db.domains,
      new LeadInterestsService(db.repository(LeadInterest), db.repository(Service)),
      { assertMayLeave: vi.fn() } as unknown as LeadQueueService,
      { emitLeadReminder } as unknown as InboxGateway,
    );
  });
  afterAll(() => db?.close());
  beforeEach(async () => {
    tenantId = (await db.tenant()).id;
  });

  it('shows each role its leads, with notes in order', async () => {
    const supervisor = await db.user(tenantId, { role: UserRole.SALES_SUPERVISOR });
    const member = await db.user(tenantId, { supervisor_id: supervisor.id });
    const stranger = await db.user(tenantId);
    const customer = await db.customer(tenantId, { name: 'Lina', city: 'Warren' });
    const lead = await db.lead(tenantId, customer.id, { assigned_to: member.id, source: 'member' });
    await db.lead(tenantId, customer.id, { assigned_to: stranger.id, source: 'stranger' });
    await db.lead(tenantId, (await db.customer(tenantId)).id, { source: 'nobody', stage: LeadStage.CLOSED });
    for (const [content, time] of [['late', 2], ['early', 1]] as const)
      await db.save(LeadNote, { tenant_id: tenantId, lead_id: lead.id, author_id: member.id, content, created_at: new Date(time) });

    const list = async (user?: User, query = {}) =>
      (await service.findAll(tenantId, { sortBy: 'created_at', sortOrder: 'ASC', ...query } as any, user)).data;
    const sources = async (user?: User, query = {}) => (await list(user, query)).map((item) => item.source);
    expect(await sources()).toEqual(['member', 'stranger', 'nobody']);
    expect(await sources(member)).toEqual(['member']);
    expect(await sources(supervisor)).toEqual(['member']);
    expect(await sources(supervisor, { assigned_to: stranger.id })).toEqual([]);
    expect(await sources(undefined, { assigned_to: 'unassigned' })).toEqual(['nobody']);
    expect(await sources(undefined, { stage: LeadStage.CLOSED })).toEqual(['nobody']);

    const [first] = await list(member);
    expect(first.notes.map((note) => note.content)).toEqual(['early', 'late']);
    expect(first.notes[0].author!.name).toBe(member.name);
    expect(first.customer.name).toBe('Lina');

    const search = async (query: string, user?: User) =>
      (await service.search(tenantId, { query } as any, user)).map((item) => item.source).sort();
    expect(await search('warren')).toEqual(['member', 'stranger']);
    expect(await search('nobod')).toEqual(['nobody']);
    expect(await search('lina', stranger)).toEqual(['stranger']);
  });

  it('finds an existing customer by phone instead of adding a second one', async () => {
    const customer = await db.customer(tenantId, { phone: '+201005550188' });
    const lead = await service.create(tenantId, { customer: { name: 'X', phone: '0100 555 0188' } } as any);
    expect(lead.customer_id).toBe(customer.id);
    expect(lead.stage).toBe(LeadStage.NEW);
  });

  it('reminds the people of each company once when a follow-up is due', async () => {
    const others = (await db.tenant()).id;
    for (const tenant of [tenantId, others]) {
      await db.user(tenant, { role: UserRole.ADMIN });
      const customer = await db.customer(tenant);
      await db.lead(tenant, customer.id, { follow_up_at: new Date(Date.now() - 1000) });
      await db.lead(tenant, customer.id, { follow_up_at: new Date(Date.now() + 1e8) });
    }
    await service.checkAndSyncLeadReminders();
    await service.checkAndSyncLeadReminders();
    for (const tenant of [tenantId, others])
      expect(await db.repository(Notification).count({ where: { tenant_id: tenant } })).toBe(1);
    expect(emitLeadReminder.mock.calls.map(([userIds]) => userIds.length)).toEqual([1, 1]);
  });

  it('deletes a lead together with its notes', async () => {
    const lead = await db.lead(tenantId, (await db.customer(tenantId)).id);
    await service.addNote(tenantId, lead.id, { content: 'x' } as any);
    await service.remove(tenantId, lead.id);
    expect(await db.repository(LeadNote).count({ where: { tenant_id: tenantId } })).toBe(0);
  });
});
