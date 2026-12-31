import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLog } from '../audit-log/entities/audit-log.entity';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { LeadQueueItem } from '../leads/entities/lead-queue-item.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { SessionService } from '../session/session.service';
import { ReassignLeadsScope } from './dto/reassign-data.dto';
import { User, UserRole } from './entities/user.entity';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let db: TestDatabase;
  let service: UsersService;
  let tenantId: string;

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new UsersService(
      db.repository(User),
      db.repository(Lead),
      db.repository(Order),
      db.repository(Notification),
      db.repository(AuditLog),
      { log: vi.fn(async () => null) } as unknown as AuditLogService,
      db.domains,
      { accessChanged: vi.fn() } as unknown as SessionService,
      db.repository(LeadQueueItem),
    );
  });
  afterAll(() => db?.close());
  beforeEach(async () => {
    tenantId = (await db.tenant()).id;
  });

  it('creates a user who can be found by email in any letter case, once', async () => {
    const dto = { name: 'New', email: 'New@Example.test', password: 'secret-1', role: UserRole.SALES_REP };
    const user = await service.create(tenantId, dto);
    expect(JSON.stringify(user)).not.toContain('password_hash');
    expect((await service.findByEmail('new@example.TEST'))!.id).toBe(user.id);
    await expect(service.create(tenantId, dto)).rejects.toThrow('Email already in use');
  });

  it('lists the team of a supervisor, and only names to a sales employee', async () => {
    const supervisor = await db.user(tenantId, { name: 'B', role: UserRole.SALES_SUPERVISOR });
    const member = await db.user(tenantId, { name: 'A', supervisor_id: supervisor.id });
    await db.user(tenantId, { name: 'C' });
    const team = await service.findAllByTenant(tenantId, supervisor);
    expect(team.map((user) => user.name)).toEqual(['A', 'B']);
    expect(team[0].supervisor!.name).toBe('B');
    const names = await service.findAllByTenant(tenantId, member);
    expect(names).toHaveLength(3);
    expect(names[0]).not.toHaveProperty('email');
  });

  it('hands open leads and running orders to another employee', async () => {
    const [from, to] = [await db.user(tenantId), await db.user(tenantId)];
    const customer = await db.customer(tenantId);
    await db.lead(tenantId, customer.id, { assigned_to: from.id });
    await db.lead(tenantId, customer.id, { assigned_to: from.id, stage: LeadStage.CLOSED });
    await db.order(tenantId, customer.id, { assigned_to: from.id });
    await db.order(tenantId, customer.id, { assigned_to: from.id, status: OrderStatus.COMPLETED });
    const people = { from_user_id: from.id, to_user_id: to.id };
    expect(await service.reassignUserData(tenantId, people)).toMatchObject({
      reassigned_leads_count: 1,
      reassigned_orders_count: 1,
    });
    expect(await service.getUserWorkloadStats(tenantId, to.id)).toMatchObject({ total_leads: 1, active_orders: 1 });
    await service.reassignUserData(tenantId, { ...people, leads_scope: ReassignLeadsScope.ALL });
    expect(await service.getUserWorkloadStats(tenantId, from.id)).toMatchObject({ total_leads: 0, total_orders: 1 });
    expect(await db.repository(Notification).count({ where: { tenant_id: tenantId, user_id: to.id } })).toBe(2);
  });

  it('deletes a user without losing leads and orders', async () => {
    const user = await db.user(tenantId);
    const customer = await db.customer(tenantId);
    await db.lead(tenantId, customer.id, { assigned_to: user.id });
    await db.order(tenantId, customer.id, { assigned_to: user.id });
    await db.save(Notification, { tenant_id: tenantId, user_id: user.id, title: 'T' });
    await service.deleteUser(tenantId, user.id);
    const left = { where: { tenant_id: tenantId, assigned_to: null } };
    expect(await db.repository(Lead).count(left)).toBe(1);
    expect(await db.repository(Order).count(left)).toBe(1);
    expect(await db.repository(Notification).count({ where: { tenant_id: tenantId } })).toBe(0);
    await expect(service.findById(tenantId, user.id)).rejects.toThrow('not found');
  });
});
