import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { Announcement } from '../announcements/entities/announcement.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLog } from '../audit-log/entities/audit-log.entity';
import { DriveAccess, DriveItem } from '../drive/entities/drive.entities';
import { SharedPassword } from '../passwords/entities/password.entities';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User, UserRole } from './entities/user.entity';
import { RetiredRolesService } from './retired-roles.service';

describe('roles that no longer exist', () => {
  let db: TestDatabase;
  let service: RetiredRolesService;

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new RetiredRolesService(
      db.repository(User), db.repository(Announcement), db.repository(SharedPassword), db.repository(DriveAccess), db.repository(DriveItem),
      new AuditLogService(db.repository(AuditLog), db.repository(User), db.repository(Tenant)),
    );
  });
  afterAll(() => db?.close());

  it('turns accounts into sales employees in every company, and takes back what was shared with these roles, once', async () => {
    const [supervisor, support] = ['sales_supervisor', 'tech_support'] as unknown as UserRole[];
    const [first, second] = [(await db.tenant()).id, (await db.tenant()).id];
    const people = [
      await db.user(first, { name: 'Huda' }), await db.user(second, { name: 'Omar' }), await db.user(first, { role: UserRole.ADMIN }), await db.user(first),
    ];
    // Past the rules for new records, which know these roles no longer.
    for (const [index, role] of [supervisor, support].entries())
      await db.repository(User).model.collection.updateOne({ email: people[index].email }, { $set: { role } });
    const author_id = people[2].id;
    const announcement = await db.save(Announcement, { tenant_id: first, title: 'عطلة', text: 'x', author_id, roles: [supervisor, UserRole.ADMIN], user_ids: [people[3].id] } as never);
    const password = await db.save(SharedPassword, { tenant_id: second, name: 'الموقع', password: 'x', changed_at: new Date(), roles: [support] } as never);
    const untouched = await db.save(SharedPassword, { tenant_id: second, name: 'آخر', password: 'x', changed_at: new Date(), roles: [UserRole.SALES_REP] } as never);
    const access = await db.save(DriveAccess, {
      tenant_id: first, drive_id: 'folder',
      grants: [{ role: supervisor, level: 'edit' }, { role: support, level: 'view' }, { user_id: people[3].id, level: 'view' }, { role: UserRole.SALES_REP, level: 'view' }],
    });

    for (let time = 0; time < 2; time++) await service.run();

    const roles = await Promise.all(people.map(async ({ id, tenant_id }) => (await db.repository(User).findOne({ where: { id, tenant_id } }))!.role));
    expect(roles).toEqual([UserRole.SALES_REP, UserRole.SALES_REP, UserRole.ADMIN, UserRole.SALES_REP]);
    expect(await db.repository(Announcement).findOne({ where: { id: announcement.id, tenant_id: first } }))
      .toMatchObject({ roles: [UserRole.ADMIN], user_ids: [people[3].id] });
    const rolesOf = async (id: string) => (await db.repository(SharedPassword).findOne({ where: { id, tenant_id: second } }))!.roles;
    expect([await rolesOf(password.id), await rolesOf(untouched.id)]).toEqual([[], [UserRole.SALES_REP]]);
    expect((await db.repository(DriveAccess).findOne({ where: { id: access.id, tenant_id: first } }))!.grants)
      .toEqual([{ user_id: people[3].id, level: 'view' }, { role: UserRole.SALES_REP, level: 'view' }]);

    const logged = async (tenant_id: string) =>
      (await db.repository(AuditLog).find({ where: { tenant_id } })).map(({ module, entity_id, old_values }) => [module, entity_id, old_values]);
    expect((await logged(first)).toSorted()).toEqual([
      ['announcements', announcement.id, { roles: [supervisor] }], ['files', access.id, { roles: [supervisor, support] }],
      ['users', people[0].id, { role: supervisor }],
    ]);
    expect((await logged(second)).toSorted()).toEqual([
      ['passwords', password.id, { roles: [support] }], ['users', people[1].id, { role: support }],
    ]);
  });
});
