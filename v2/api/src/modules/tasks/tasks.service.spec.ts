import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { runAsTenant } from '../../database';
import type { AuditLogService } from '../audit-log/audit-log.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SessionUser } from '../session/session.service';
import { User, UserRole } from '../users/entities/user.entity';
import { CreateTaskDto, UpdateTaskDto } from './dto/task.dto';
import { Task } from './entities/task.entity';
import { TasksService } from './tasks.service';

describe('tasks', () => {
  let db: TestDatabase;
  let service: TasksService;
  let tenant_id: string;
  let admin: User;
  let supervisor: User;
  let rep: User;
  let stranger: User;
  let notified: object[];
  let logged: object[];

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  beforeEach(async () => {
    notified = [];
    logged = [];
    service = new TasksService(
      db.repository(Task), db.repository(User),
      { create: async (_: string, values: object) => void notified.push(values) } as unknown as NotificationsService,
      { log: async (_: string, values: object) => void logged.push(values) } as unknown as AuditLogService,
    );
    tenant_id = (await db.tenant()).id;
    admin = await db.user(tenant_id, { role: UserRole.ADMIN });
    supervisor = await db.user(tenant_id, { role: UserRole.SALES_SUPERVISOR });
    rep = await db.user(tenant_id, { supervisor_id: supervisor.id });
    stranger = await db.user(tenant_id);
  });
  afterAll(() => db?.close());

  const as = <R>(work: () => R) => runAsTenant(tenant_id, work);
  const session = ({ id, role }: User) => ({ id, userId: id, role }) as SessionUser;
  const add = (user: User, values: Partial<CreateTaskDto> = {}) => as(() => service.create(tenant_id, session(user), { title: 'task', ...values }));
  const change = (user: User, id: string, values: UpdateTaskDto) => as(() => service.update(tenant_id, session(user), id, values));
  const list = async (user: User, view: 'mine' | 'given' = 'mine', status: 'open' | 'done' = 'open') =>
    (await as(() => service.findAll(tenant_id, session(user), { view, status }))).map(({ title }) => title);

  it('keeps the tasks of a person to that person', async () => {
    const { id } = await add(rep, { title: 'private' });
    expect(await list(rep)).toEqual(['private']);
    expect([await list(admin), await list(admin, 'given'), await list(supervisor)]).toEqual([[], [], []]);
    for (const user of [admin, supervisor]) {
      await expect(change(user, id, { title: 'x' })).rejects.toThrow('غير موجودة');
      await expect(as(() => service.remove(tenant_id, session(user), id))).rejects.toThrow('غير موجودة');
    }
    expect([notified, logged]).toEqual([[], []]);
  });

  it('lets managers give tasks, supervisors only to their team', async () => {
    await expect(add(rep, { user_id: stranger.id })).rejects.toThrow('لنفسك فقط');
    await expect(add(supervisor, { user_id: stranger.id })).rejects.toThrow('فريقك');
    await expect(add(admin, { user_id: (await db.user((await db.tenant()).id)).id })).rejects.toThrow('غير موجود');
    const stopped = await db.user(tenant_id, { is_active: false });
    await expect(add(admin, { user_id: stopped.id })).rejects.toThrow('غير نشط');

    const given = await add(supervisor, { title: 'call', user_id: rep.id });
    expect(given).toMatchObject({ user_id: rep.id, user_name: rep.name, given_by: supervisor.name, can_edit: true });
    expect(await list(rep)).toEqual(['call']);
    expect([await list(supervisor), await list(supervisor, 'given')]).toEqual([[], ['call']]);
    expect(notified).toEqual([expect.objectContaining({ user_id: rep.id, description: 'call', reference_type: 'task' })]);
    expect(logged).toEqual([expect.objectContaining({ user_id: supervisor.id, action: 'ASSIGN', entity_id: given.id })]);
  });

  it('lets whoever was given a task only say whether it is done', async () => {
    const { id } = await add(admin, { user_id: rep.id });
    await expect(change(rep, id, { title: 'other' })).rejects.toThrow('تحديد إنجازها');
    await expect(as(() => service.remove(tenant_id, session(rep), id))).rejects.toThrow('حذفها');
    expect(await change(rep, id, { is_done: true })).toMatchObject({ is_done: true, done_at: expect.any(Date), can_edit: false });
    expect([await list(rep), await list(rep, 'mine', 'done'), await list(admin, 'given', 'done')]).toEqual([[], ['task'], ['task']]);
    expect(await change(rep, id, { is_done: false })).toMatchObject({ is_done: false, done_at: null });

    await change(admin, id, { user_id: stranger.id });
    expect([await list(rep), await list(stranger)]).toEqual([[], ['task']]);
    expect(await as(() => service.remove(tenant_id, session(admin), id))).toEqual({ deleted: true });
    expect(logged).toHaveLength(3);
  });

  it('stores a time, a whole day or no date, and can switch between them', async () => {
    const { id, ...task } = await add(rep, { due_at: '2027-01-15T10:30:20.500+03:00' });
    expect(task).toMatchObject({ due_at: new Date('2027-01-15T07:30:20Z'), is_all_day: false });
    expect(await change(rep, id, { due_at: '2027-01-16', is_all_day: true })).toMatchObject({ due_at: new Date('2027-01-16T00:00:00Z'), is_all_day: true });
    expect(await change(rep, id, { title: 'new', notes: 'n' })).toMatchObject({ title: 'new', notes: 'n', is_all_day: true });
    expect(await change(rep, id, { due_at: null, notes: '' })).toMatchObject({ due_at: null, is_all_day: false, notes: null, title: 'new' });
  });

  it('stores an end and a color', async () => {
    const start = '2027-01-15T16:00:00+03:00';
    const end = '2027-01-15T17:00:00+03:00';
    const { id, ...task } = await add(rep, { due_at: start, ends_at: end, color: 'basil' });
    expect(task).toMatchObject({ due_at: new Date(start), ends_at: new Date(end), color: 'basil' });
    expect(await change(rep, id, { title: 'x' })).toMatchObject({ ends_at: new Date(end), color: 'basil' });
    expect(await change(rep, id, { due_at: '2027-01-16T10:00:00Z' })).toMatchObject({ ends_at: new Date('2027-01-16T11:00:00Z') });
    for (const ends_at of ['2027-01-16T10:00:00Z', '2027-01-15T10:00:00Z']) await expect(change(rep, id, { ends_at })).rejects.toThrow('بعد وقت البداية');
    expect(await change(rep, id, { ends_at: null, color: null })).toMatchObject({ due_at: new Date('2027-01-16T10:00:00Z'), ends_at: null, color: null });
    expect(await change(rep, id, { ends_at: '2027-01-17T01:00:00Z' })).toMatchObject({ ends_at: new Date('2027-01-17T01:00:00Z') });
    expect(await change(rep, id, { due_at: '2027-01-16', is_all_day: true })).toMatchObject({ ends_at: null });
    expect(await add(rep, { ends_at: end })).toMatchObject({ due_at: null, ends_at: null });
    const given = await add(admin, { user_id: rep.id });
    await expect(change(rep, given.id, { color: 'sage' })).rejects.toThrow('تحديد إنجازها');
  });

  it('keeps a task whose maker was deleted, for the employee to manage', async () => {
    const { id } = await add(admin, { user_id: rep.id });
    await as(() => db.repository(User).delete({ id: admin.id, tenant_id }));
    expect(await change(rep, id, { title: 'mine now' })).toMatchObject({ title: 'mine now', can_edit: true, given_by: null });
    await as(() => db.repository(User).delete({ id: rep.id, tenant_id }));
    expect(await as(() => db.repository(Task).count({ where: { tenant_id } }))).toBe(0);
  });

  it('refuses unusable values', async () => {
    const isValid = async (type: new () => object, values: object) => (await validate(plainToInstance(type, values))).length === 0;
    expect(await isValid(CreateTaskDto, { title: ' x ', notes: null, due_at: null })).toBe(true);
    expect(await isValid(UpdateTaskDto, { is_done: true })).toBe(true);
    for (const values of [{}, { title: '  ' }, { title: 'x'.repeat(301) }, { title: 'x', due_at: 'tomorrow' }, { title: 'x', due_at: '2027-02-30' }, { title: 'x', user_id: '1' }, { title: 'x', color: 'red' }, { title: 'x', ends_at: '5' }])
      expect([values, await isValid(CreateTaskDto, values)]).toEqual([values, false]);
    for (const values of [{ title: null }, { is_done: null }]) expect(await isValid(UpdateTaskDto, values)).toBe(false);
  });
});
