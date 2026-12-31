import * as ExcelJS from 'exceljs';
import { startTestApp } from '../../../test/support/app';
import { Customer } from '../customers/entities/customer.entity';
import { Domain } from '../domains/entities/domain.entity';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { Service } from '../domains/entities/service.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { LeadInterest } from './entities/lead-interest.entity';
import { LeadNote } from './entities/lead-note.entity';
import { LeadQueueItem } from './entities/lead-queue-item.entity';
import { Lead, LeadStage } from './entities/lead.entity';

type Body = Record<string, any>;
const phone = (index: number) => `+90532000${String(index).padStart(4, '0')}`;

describe('numbers given out in batches', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let tenant_id: string;
  let admin: User;
  let supervisor: User;
  let ali: User;
  let sara: User;
  let visas: Domain;
  let other: Domain;
  let tourist: Service;

  beforeAll(async () => {
    api = await startTestApp();
  });
  afterAll(() => api?.close());
  beforeEach(async () => {
    const { db } = api;
    tenant_id = (await db.tenant()).id;
    admin = await db.user(tenant_id, { role: UserRole.ADMIN });
    supervisor = await db.user(tenant_id, { role: UserRole.SALES_SUPERVISOR }, false);
    [visas, other] = [await db.domain(tenant_id, { name: 'Visas' }), await db.domain(tenant_id, { name: 'Other' })];
    ali = await db.user(tenant_id, { name: 'Ali', supervisor_id: supervisor.id }, false);
    sara = await db.user(tenant_id, { name: 'Sara', supervisor_id: supervisor.id }, false);
    for (const { id } of [supervisor, ali, sara]) await db.member(tenant_id, visas.id, id);
    tourist = await db.save(Service, { tenant_id, domain_id: visas.id, name: 'Tourist visa' });
  });

  const csv = (rows: string[][]) => new Blob([rows.map((row) => row.join(',')).join('\n')]);
  const list = (count: number, from = 1) =>
    csv([['Phone', 'Name'], ...Array.from({ length: count }, (_, index) => [phone(from + index), `Customer ${from + index}`])]);
  const form = (file: Blob, fields: Body, name = 'list.csv') => {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.append(key, typeof value === 'string' ? value : JSON.stringify(value));
    body.append('file', file, name);
    return body;
  };
  const review = (file: Blob, mapping: Body = { phone: 0, name: 1 }, name?: string) =>
    api.request('POST', '/lead-distributions/preview', admin, form(file, { domain_id: visas.id, mapping }, name));
  const give = async (file: Blob, fields: Body = {}, user = admin) =>
    api.request('POST', '/lead-distributions', user, form(file, {
      domain_id: visas.id, id: fields.id ?? (await review(list(1, 900))).body.id, name: 'January', mapping: { phone: 0, name: 1 },
      user_ids: [ali.id], batch_size: 2, ...fields,
    }));
  const current = async (user: User, headers = {}): Promise<Body> =>
    (await api.request('GET', '/lead-distributions/current', user, undefined, headers)).body;
  const phonesOf = async (user: User) => (await current(user)).leads.map(({ customer }: Body) => customer.phone);
  const contact = (id: string, body: Body = {}, user = ali) =>
    api.request('POST', `/leads/${id}/contacts`, user, { method: 'call', outcome: 'no_answer', ...body });
  const answerAll = async (user: User) => {
    for (const { id } of (await current(user)).leads) expect((await contact(id, {}, user)).status).toBe(201);
  };
  const count = (entity: new () => object) => api.database.repository(entity).count({ where: { tenant_id } as object });
  const lists = async () => (await api.request('GET', '/lead-distributions', admin)).body.data as Body[];

  it('shows the next batch only after feedback on every number of the current one', async () => {
    expect((await give(list(5))).body).toMatchObject({ created: 5 });
    expect(await phonesOf(ali)).toEqual([phone(1), phone(2)]);
    // What waits does not exist anywhere else.
    expect([await count(Lead), await count(Customer)]).toEqual([2, 2]);
    expect((await api.request('GET', '/leads', ali)).body.data).toHaveLength(2);
    expect((await api.request('POST', '/leads/search', ali, { query: 'Customer 3' })).body.data ?? []).toHaveLength(0);

    const first = await current(ali);
    expect(first).toMatchObject({ name: 'January', batch: 1, done: 0, waiting: 3, elsewhere: 0 });
    await contact(first.leads[0].id);
    // Neither a plain note nor a change of stage is feedback.
    await api.request('POST', `/leads/${first.leads[1].id}/notes`, ali, { content: 'x' });
    await api.request('PATCH', `/leads/${first.leads[1].id}/stage`, ali, { stage: 'closed' });
    expect(await current(ali)).toMatchObject({ batch: 1, done: 1, waiting: 3, leads: [{ id: first.leads[1].id }] });
    expect(await count(Lead)).toBe(2);

    // Feedback opens the next batch at once, not only when the page is visited.
    await contact(first.leads[1].id);
    expect(await count(Lead)).toBe(4);
    expect(await current(ali)).toMatchObject({ batch: 2, done: 0, waiting: 1 });
    await answerAll(ali);
    expect(await phonesOf(ali)).toEqual([phone(5)]);
    await answerAll(ali);
    expect(await current(ali)).toMatchObject({ name: null, batch: null, done: 0, waiting: 0, leads: [] });
  });

  it('asks for written feedback when somebody was talked to', async () => {
    await give(list(3), { batch_size: 1 });
    const [lead] = (await current(ali)).leads;
    expect((await contact(lead.id, { outcome: 'not_interested', note: '  ' })).status).toBe(400);
    expect((await contact(lead.id, { outcome: 'not_interested', note: 'Has one already' })).status).toBe(201);
    const [second] = (await current(ali)).leads;
    expect(second.id).not.toBe(lead.id);
    expect((await contact(second.id, { outcome: 'wrong_number' })).status).toBe(201);
    // A lead that is in no batch keeps the optional note.
    expect((await contact(lead.id, { outcome: 'not_interested' })).status).toBe(201);

    const [{ id, outcomes, employees }] = await lists();
    expect(outcomes).toEqual({ not_interested: 1, wrong_number: 1 });
    expect(employees).toEqual([{ user_id: ali.id, name: 'Ali', done: 2, open: 1, waiting: 0, dropped: 0 }]);
    const { data, meta } = (await api.request('GET', `/lead-distributions/${id}/items?status=done`, admin)).body;
    expect(meta.total).toBe(2);
    expect(data[0]).toMatchObject({ phone: phone(1), outcome: 'not_interested', feedback: 'Has one already', user_name: 'Ali', batch: 1 });
  });

  it('gives the rows out in turn, and each employee has a pace of their own', async () => {
    await give(list(5), { user_ids: [ali.id, sara.id], batch_size: 1 });
    expect([await phonesOf(ali), await phonesOf(sara)]).toEqual([[phone(1)], [phone(2)]]);
    await answerAll(ali);
    expect([await phonesOf(ali), await phonesOf(sara)]).toEqual([[phone(3)], [phone(2)]]);
    expect((await current(ali)).waiting).toBe(1);
    const sent = await api.database.repository(Notification).find({ where: { tenant_id, reference_type: 'lead_batch' } });
    expect(sent.map(({ user_id }) => user_id).toSorted()).toEqual([ali.id, sara.id].toSorted());
  });

  it('works through several lists one after the other', async () => {
    await give(list(2));
    await give(list(2, 11), { name: 'February', batch_size: 5 });
    expect(await current(ali)).toMatchObject({ name: 'January', waiting: 2 });
    await answerAll(ali);
    expect(await current(ali)).toMatchObject({ name: 'February', batch: 1, waiting: 0 });
    expect(await phonesOf(ali)).toEqual([phone(11), phone(12)]);
  });

  it('opens one batch only when several requests ask at the same moment', async () => {
    await give(list(9), { batch_size: 3 });
    const { leads } = await current(ali);
    await contact(leads[0].id);
    await Promise.all([contact(leads[1].id), contact(leads[2].id), current(ali), current(ali), current(ali)]);
    expect((await current(ali)).leads).toHaveLength(3);
    expect(await count(Lead)).toBe(6);
  });

  it('keeps the employee from passing a number on, but not the manager', async () => {
    await give(list(4));
    const { leads } = await current(ali);
    const assign = (user: User, assigned_to: string | null, id = leads[0].id) => api.request('PATCH', `/leads/${id}`, user, { assigned_to });
    expect((await assign(ali, sara.id)).status).toBe(400);
    expect((await assign(ali, null)).status).toBe(400);
    expect((await assign(supervisor, sara.id)).status).toBe(200);
    expect(await phonesOf(ali)).toEqual([phone(2)]);
    expect(await phonesOf(sara)).toEqual([]);
    expect((await api.request('DELETE', `/leads/${leads[1].id}`, admin)).status).toBeLessThan(300);
    expect(await phonesOf(ali)).toEqual([phone(3), phone(4)]);
    expect((await lists())[0].employees[0]).toMatchObject({ dropped: 2, open: 2 });
    // Once there is feedback, the lead is like any other.
    await contact((await current(ali)).leads[0].id);
    expect((await assign(ali, sara.id, (await api.request('GET', '/leads', ali)).body.data
      .find(({ customer }: Body) => customer.phone === phone(3)).id)).status).toBe(200);

    // A supervisor with a batch of their own is an employee here.
    await give(list(1, 50), { user_ids: [supervisor.id] });
    const [own] = (await current(supervisor)).leads;
    expect((await assign(supervisor, ali.id, own.id)).status).toBe(400);
    expect((await api.request('DELETE', `/leads/${own.id}`, supervisor)).status).toBe(400);
  });

  it('says why rows are refused, and leaves out numbers that somebody works on', async () => {
    const busy = await api.db.customer(tenant_id, { phone: phone(1), domain_ids: [visas.id] });
    await api.db.lead(tenant_id, busy.id, { domain_id: visas.id, assigned_to: sara.id });
    const known = await api.db.customer(tenant_id, { phone: phone(2), name: 'Known', domain_ids: [other.id] });
    await api.db.lead(tenant_id, known.id, { domain_id: visas.id, stage: LeadStage.CLOSED });
    await give(list(3, 20), { batch_size: 1, user_ids: [sara.id] });

    const file = csv([
      ['Phone', 'Name', 'Service', 'Notes'],
      [phone(1), 'Busy'], [phone(2), 'Again', 'Tourist visa', 'VIP'], ['0532 000 00 03', ''], [phone(3), 'Repeated'],
      ['', 'Nobody'], ['call me', 'Wrong'], [phone(22), 'Waits'], [phone(4), 'x', 'Cars'], ['0532 111 22 33 / 0532 111 22 44', 'Two'],
    ]);
    const mapping = { phone: 0, name: 1, services: 2, notes: 3 };
    const { status, body } = await review(file, mapping);
    expect([status, body.ready, body.refused]).toEqual([200, 2, 7]);
    expect(body.problems.map(({ row }: Body) => row)).toEqual([2, 5, 6, 7, 8, 9, 10]);
    expect(await count(LeadQueueItem)).toBe(3);

    const before = [await count(LeadNote), await count(LeadInterest)];
    expect((await give(file, { mapping, batch_size: 5 })).body.created).toBe(2);
    const { leads } = await current(ali);
    expect(leads.map(({ customer }: Body) => customer.name)).toEqual(['Known', phone(3)]);
    expect(leads[0]).toMatchObject({ customer_id: known.id, stage: 'new', notes: [{ content: 'ملاحظات الاستيراد: VIP' }] });
    expect(leads[0].interests[0].service.name).toBe(tourist.name);
    expect([await count(LeadNote), await count(LeadInterest)]).toEqual([before[0] + 1, before[1] + 1]);
    expect(leads[1].customer.country).toBe('TR');
  });

  it('checks again for an open lead when the batch opens', async () => {
    await give(list(4), { batch_size: 1 });
    for (const index of [2, 3]) {
      const customer = await api.db.customer(tenant_id, { phone: phone(index), domain_ids: [visas.id] });
      await api.db.lead(tenant_id, customer.id, { domain_id: visas.id, assigned_to: sara.id });
    }
    await answerAll(ali);
    expect(await phonesOf(ali)).toEqual([phone(4)]);
    expect((await lists())[0].employees[0]).toMatchObject({ done: 1, dropped: 2, open: 1, waiting: 0 });
  });

  it('moves the rest to another employee, and takes back what nobody has seen', async () => {
    await give(list(6));
    await contact((await current(ali)).leads[0].id);
    const [{ id }] = await lists();
    const move = (body: Body, user = admin) => api.request('POST', `/lead-distributions/${id}/transfer`, user, body);
    const outsider = await api.db.user(tenant_id, {}, false);
    expect((await move({ from_user_id: ali.id, to_user_id: outsider.id })).status).toBe(400);
    expect((await move({ from_user_id: ali.id, to_user_id: ali.id })).status).toBe(400);
    expect((await move({ from_user_id: ali.id, to_user_id: sara.id })).body).toEqual({ moved: 5 });
    expect(await phonesOf(ali)).toEqual([]);
    expect(await phonesOf(sara)).toEqual([phone(2)]);
    expect((await move({ from_user_id: ali.id, to_user_id: sara.id })).status).toBe(400);
    expect((await api.request('DELETE', `/lead-distributions/${id}/waiting`, admin)).body).toEqual({ cancelled: 4 });
    expect((await api.request('DELETE', `/lead-distributions/${id}/waiting`, admin)).status).toBe(400);
    expect(await current(sara)).toMatchObject({ waiting: 0, leads: [{}] });
  });

  it('follows an employee who hands over everything, or whose account is deleted', async () => {
    await give(list(5));
    await api.request('POST', '/users/reassign-data', admin, { from_user_id: ali.id, to_user_id: sara.id });
    expect(await current(ali)).toMatchObject({ waiting: 0, leads: [] });
    expect(await phonesOf(sara)).toEqual([phone(1), phone(2)]);
    expect((await current(sara)).waiting).toBe(3);

    await api.database.repository(User).delete({ id: sara.id, tenant_id });
    const [{ id, employees }] = await lists();
    expect(employees).toEqual([{ user_id: null, name: null, open: 2, waiting: 3, done: 0, dropped: 0 }]);
    expect((await api.request('POST', `/lead-distributions/${id}/transfer`, admin, { from_user_id: null, to_user_id: ali.id })).body.moved).toBe(5);
    expect(await phonesOf(ali)).toEqual([phone(1), phone(2)]);
  });

  it('shows nothing of a domain that the employee has left, and says when the batch is in another one', async () => {
    await give(list(3));
    await api.db.member(tenant_id, other.id, ali.id);
    expect(await current(ali, { 'x-domain-id': other.id })).toMatchObject({ leads: [], elsewhere: 2 });
    await give(list(1, 30), { domain_id: other.id });
    await api.database.repository(DomainMember).delete({ tenant_id, user_id: ali.id, domain_id: visas.id });
    expect(await current(ali)).toMatchObject({ leads: [{ customer: { phone: phone(30) } }], elsewhere: 0 });
  });

  it('is for administrators, and stores a list once', async () => {
    const id = (await review(list(1))).body.id;
    for (const user of [supervisor, ali]) {
      expect((await give(list(1), { id }, user)).status).toBe(403);
      expect((await api.request('GET', '/lead-distributions', user)).status).toBe(403);
      expect((await api.request('GET', `/lead-distributions/${id}/items`, user)).status).toBe(403);
    }
    const support = await api.db.user(tenant_id, { role: UserRole.TECH_SUPPORT }, false);
    await api.db.member(tenant_id, visas.id, support.id);
    for (const user_ids of [[], [support.id], [ali.id, ali.id]]) expect((await give(list(1), { user_ids })).status).toBe(400);
    for (const batch_size of [0, 101, 1.5]) expect((await give(list(1), { batch_size })).status).toBe(400);
    for (const mapping of [{ name: 1 }, { phone: 7 }, { phone: 'length' }, { phone: 0, password: 1 }])
      expect((await give(list(1), { mapping })).status).toBe(400);
    expect((await give(csv([[phone(1), 'No headers'], [phone(2), 'x']]))).status).toBe(400);
    expect(await count(LeadQueueItem)).toBe(0);

    const answers = await Promise.all([give(list(3), { id }), give(list(3), { id })]);
    expect(answers.map(({ status, body }) => [status, body.created])).toEqual([[201, 3], [201, 3]]);
    expect((await give(list(3), { id })).body.created).toBe(3);
    expect(await count(LeadQueueItem)).toBe(3);
    expect((await give(list(3))).status).toBe(400);
  });

  it('reads the Excel template of the import, and long lists', async () => {
    const template = await api.request('GET', '/leads/bulk-import-template', admin);
    expect(template.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Numbers');
    sheet.addRow(['Name', 'Phone']);
    for (let index = 0; index < 1200; index += 1) sheet.addRow([`Row ${index}`, Number(phone(index).slice(1))]);
    workbook.addWorksheet('More').addRow(['ignored']);
    const file = new Blob([await workbook.xlsx.writeBuffer()]);
    const read = await api.request('POST', '/lead-distributions/preview', admin, form(file, { domain_id: visas.id }, 'list.xlsx'));
    expect(read.body).toMatchObject({ headers: ['Name', 'Phone'], samples: { length: 5 } });
    const mapping = { phone: 1, name: 0 };
    expect((await review(file, mapping, 'list.xlsx')).body).toMatchObject({ ready: 1200, refused: 0 });
  });
});
