import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { AuditLogService } from './audit-log.service';
import { SearchAuditLogsDto } from './dto/search-audit-logs.dto';
import { AuditLog, AuditLogAction } from './entities/audit-log.entity';

describe('AuditLogService', () => {
  let db: TestDatabase;
  let service: AuditLogService;
  let company: Tenant;
  let supervisor: User;

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new AuditLogService(db.repository(AuditLog), db.repository(User), db.repository(Tenant));
    company = await db.tenant();
    supervisor = await db.user(company.id, { role: UserRole.SALES_SUPERVISOR });
    const member = await db.user(company.id, { name: 'Huda', supervisor_id: supervisor.id });
    const stranger = await db.user(company.id);
    const entry = (user_id: string, action: AuditLogAction, module: string, values: Partial<AuditLog> = {}) =>
      db.save(AuditLog, { tenant_id: company.id, user_id, action, module, entity_type: 'Order', ...values });
    await entry(member.id, AuditLogAction.UPDATE, 'orders', { description: 'Changed the price' });
    await entry(member.id, AuditLogAction.LOGIN, 'auth');
    await entry(stranger.id, AuditLogAction.DELETE, 'orders');
    await entry(stranger.id, AuditLogAction.UPDATE, 'users');
    await entry(stranger.id, AuditLogAction.UPDATE, 'orders', {
      description: 'تم إلغاء الطلب',
      created_at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    });
    const other = await db.tenant();
    await db.save(AuditLog, { tenant_id: other.id, action: AuditLogAction.DELETE, entity_type: 'Order' });
  });
  afterAll(() => db?.close());

  const total = async (filter: Partial<SearchAuditLogsDto>, user?: User) =>
    (await service.search(company.id, filter as SearchAuditLogsDto, user)).meta.total;

  it('finds entries by every filter', async () => {
    expect(await total({})).toBe(4);
    expect(await total({ include_logins: true })).toBe(5);
    expect(await total({ module: 'auth' })).toBe(1);
    expect(await total({ action: AuditLogAction.UPDATE })).toBe(3);
    expect(await total({ sensitive_only: true })).toBe(3);
    expect(await total({ search: 'huda' })).toBe(1);
    expect(await total({ search: 'the price' })).toBe(1);
    expect(await total({ from_date: new Date(Date.now() - 1e8).toISOString() })).toBe(3);
    expect(await total({ to_date: new Date(Date.now() - 1e8).toISOString() })).toBe(1);
    const { data } = await service.search(company.id, { search: 'huda', pageSize: 1 } as SearchAuditLogsDto);
    expect(data[0].user.name).toBe('Huda');
  });

  it('shows supervisors what their team did', async () => {
    expect(await total({ include_logins: true }, supervisor)).toBe(2);
    expect(await service.getStats(company.id, supervisor)).toMatchObject({ total_count: 2, critical_count: 0 });
  });

  it('counts entries, sensitive ones and active users', async () => {
    expect(await service.getStats(company.id)).toMatchObject({
      total_count: 5,
      total_week: 4,
      critical_count: 3,
      active_users_today: 2,
    });
  });

  it('records one entry for a double click', async () => {
    const { id } = await db.tenant();
    const dto = { action: AuditLogAction.UPDATE, entity_type: 'Order', new_values: { price: 5 } };
    const first = await service.logAction(id, dto);
    expect(first).toMatchObject({ tenant_id: id, new_values: { price: 5 } });
    expect((await service.log(id, dto))!.id).toBe(first!.id);
  });
});
