import * as ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import { startTestApp } from '../../../test/support/app';
import { Domain } from '../domains/entities/domain.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { DirectoryImport, DirectoryKind, DirectoryRecord } from './entities/directory-record.entity';

const COMPANY = DirectoryKind.COMPANY;
const mapping = { name: 0, country: 1, detail: 2, whatsapp: 3, email: 4 };
const header = 'الشركة,الدولة,القطاع,واتساب,البريد';

describe('directories', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let tenantId: string;
  let domain: Domain;
  let elsewhere: Domain;
  let [admin, supervisor, rep, stranger, support]: User[] = [];

  beforeAll(async () => {
    api = await startTestApp();
    tenantId = (await api.db.tenant()).id;
    [domain, elsewhere] = [await api.db.mainDomain(tenantId), await api.db.domain(tenantId)];
    admin = await api.db.user(tenantId, { role: UserRole.ADMIN });
    supervisor = await api.db.user(tenantId, { role: UserRole.SALES_SUPERVISOR });
    rep = await api.db.user(tenantId, { supervisor_id: supervisor.id });
    stranger = await api.db.user(tenantId);
    support = await api.db.user(tenantId, { role: UserRole.TECH_SUPPORT });
  });
  afterAll(() => api?.close());
  beforeEach(() => Promise.all([DirectoryRecord, DirectoryImport].map((entity) =>
    api.database.repository<object>(entity).delete({ tenant_id: tenantId } as object))));

  const post = (path: string, user: User, body: unknown) => api.request('POST', `/directory/${path}`, user, body);
  const form = (content: string | Buffer, fields: Record<string, unknown>, name = 'شركات.csv') => {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.append(key, typeof value === 'string' ? value : JSON.stringify(value));
    body.append('file', new Blob([typeof content === 'string' ? content : new Uint8Array(content)]), name);
    return body;
  };
  const preview = (user: User, lines: string[], fields: object = {}) =>
    post('imports/preview', user, form([header, ...lines].join('\n'), { kind: COMPANY, domain_id: domain.id, mapping, ...fields }));
  /** Reviews the lines and stores them with these decisions. */
  const load = async (user: User, lines: string[], decide: (row: any) => object, owner_ids: string[], fields: object = {}) => {
    const { body: review } = await preview(user, lines);
    const decisions = review.rows.map((row: any) => ({ row: row.row, ...decide(row) }));
    const all = { kind: COMPANY, domain_id: domain.id, mapping, import_id: review.import_id, review: review.review, decisions, owner_ids, ...fields };
    const send = (changes: object = {}) => post('imports', user, form([header, ...lines].join('\n'), { ...all, ...changes }));
    return { review, send, ...(await send()) };
  };
  const create = () => ({ action: 'create' });
  const store = (values: Partial<DirectoryRecord>) =>
    api.db.save(DirectoryRecord, { tenant_id: tenantId, domain_id: domain.id, kind: COMPANY, name: 'x', country: 'مصر', ...values });
  const all = () => api.database.repository(DirectoryRecord).find({ where: { tenant_id: tenantId }, order: { created_at: 'ASC' } });
  const names = async (user: User, filter: object = {}) =>
    (await post('search', user, { kind: COMPANY, ...filter })).body.data.map(({ name }: DirectoryRecord) => name).sort();

  it('shows records by role, and searches in them', async () => {
    await store({ name: 'Mine', owner_id: rep.id, whatsapp: '+201001234567' });
    await store({ name: 'Boss', owner_id: supervisor.id, country: 'السعودية' });
    await store({ name: 'Other', owner_id: stranger.id });
    await store({ name: 'Free', email: 'info@free.test' });
    await store({ name: 'Far', domain_id: elsewhere.id });
    await store({ name: 'Person', kind: DirectoryKind.INDIVIDUAL });

    expect(await names(admin)).toEqual(['Boss', 'Far', 'Free', 'Mine', 'Other']);
    expect(await names(admin, { domain_id: elsewhere.id })).toEqual(['Far']);
    expect(await names(supervisor)).toEqual(['Boss', 'Free', 'Mine']);
    expect(await names(rep)).toEqual(['Mine']);
    expect((await post('search', support, { kind: COMPANY })).status).toBe(403);
    expect(await names(supervisor, { owner: 'me' })).toEqual(['Boss']);
    expect(await names(supervisor, { owner: 'unassigned' })).toEqual(['Free']);
    expect(await names(supervisor, { owner: stranger.id })).toEqual([]);
    expect(await names(admin, { query: '0100 123' })).toEqual(['Mine']);
    expect(await names(admin, { query: 'INFO@' })).toEqual(['Free']);
    expect(await names(admin, { query: '.*' })).toEqual([]);
    expect(await names(admin, { country: 'السعودية' })).toEqual(['Boss']);
    const { body } = await post('search', admin, { kind: COMPANY, pageSize: 2 });
    expect(body).toMatchObject({ meta: { total: 5, totalPages: 3 }, countries: ['السعودية', 'مصر'] });
  });

  it('assigns in turns, to people who may have the records', async () => {
    const records: DirectoryRecord[] = [];
    for (const name of ['1', '2', '3']) records.push(await store({ name }));
    const ids = records.map(({ id }) => id);
    const body = { kind: COMPANY, ids, expected_count: 3 };
    expect((await post('assign', rep, { ...body, owner_ids: [rep.id] })).status).toBe(403);
    expect((await post('assign', supervisor, { ...body, owner_ids: [stranger.id] })).status).toBe(403);
    expect((await post('assign', admin, { ...body, owner_ids: [support.id] })).status).toBe(400);
    expect((await post('assign', admin, { ...body, expected_count: 2, owner_ids: [rep.id] })).status).toBe(409);
    expect((await post('assign', supervisor, { ...body, owner_ids: [rep.id, supervisor.id] })).body).toEqual({ assigned: 3 });
    expect((await names(rep)).length).toBe(2);
    await store({ name: 'Far', domain_id: elsewhere.id });
    expect((await post('assign', admin, { kind: COMPANY, expected_count: 4, owner_ids: [rep.id] })).status).toBe(400);
    expect((await post('assign', admin, { kind: COMPANY, owner: rep.id, expected_count: 2, owner_ids: [] })).body).toEqual({ assigned: 2 });
    expect(await names(rep)).toEqual([]);
  });

  it('deletes exactly what was seen, within the reach of the user', async () => {
    await store({ name: 'Mine', owner_id: rep.id });
    const other = await store({ name: 'Other', owner_id: stranger.id });
    const remove = (user: User, body: object) => post('delete', user, { kind: COMPANY, ...body });
    expect((await remove(rep, { expected_count: 1 })).status).toBe(403);
    expect((await remove(supervisor, { ids: [other.id], expected_count: 1 })).status).toBe(409);
    expect((await remove(supervisor, { expected_count: 2 })).status).toBe(409);
    expect((await remove(supervisor, { expected_count: 1 })).body).toEqual({ deleted: 1 });
    expect(await names(admin)).toEqual(['Other']);
  });

  it('reads the headers of CSV and Excel files', async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('a').addRows([['الاسم', 'واتساب'], ['Omar', 201001234567]]);
    const excel = Buffer.from(await book.xlsx.writeBuffer());
    const { body } = await post('imports/preview', supervisor, form(excel, { kind: 'individual', domain_id: domain.id }, 'أفراد.xlsx'));
    expect(body).toEqual({ headers: ['الاسم', 'واتساب'], samples: [{ row: 2, cells: ['Omar', '201001234567'] }] });
    expect((await post('imports/preview', supervisor, form('x', { kind: COMPANY }, 'a.pdf'))).status).toBe(400);
    expect((await preview(rep, ['A,B'])).status).toBe(403);
    expect((await preview(admin, ['A,B'], { domain_id: undefined, mapping: { name: 0 } })).status).toBe(400);
    expect((await preview(supervisor, ['A,B'], { domain_id: elsewhere.id })).status).toBe(400);
    expect((await preview(supervisor, ['A,B'], { mapping: 'x' })).status).toBe(400);
  });

  it('marks invalid, repeated and known rows', async () => {
    await store({ name: 'Nile Co', country: 'مصر', whatsapp: '+201001234567', detail: 'Old' });
    await store({ name: 'Twin', country: 'مصر' });
    await store({ name: 'twin', country: 'مصر' });
    await store({ name: 'Taken', country: 'مصر', owner_id: stranger.id });
    const { body } = await preview(supervisor, [
      'New,مصر,,,', 'NEW,مصر,,,', 'Renamed,مصر,Food,00201001234567,', 'TWIN,مصر,,,', 'Taken,مصر,,,', ',مصر,,0100,bad', 'New,قطر,,,',
    ]);
    expect(body.rows.map(({ row, status }: any) => [row, status])).toEqual([
      [2, 'new'], [3, 'duplicate'], [4, 'duplicate'], [5, 'ambiguous'], [6, 'invalid'], [7, 'invalid'], [8, 'new'],
    ]);
    expect(body.rows[1].reason).toContain('الصف 2');
    expect(body.rows[2].matches[0].differences).toEqual([
      { field: 'اسم الشركة', current: 'Nile Co', imported: 'Renamed' }, { field: 'القطاع', current: 'Old', imported: 'Food' },
    ]);
    expect(body.rows[3].matches).toHaveLength(2);
    expect(body.rows[4].matches).toEqual([]);
    expect(await all()).toHaveLength(4);

    // People may share a name, but need a number or an address.
    const people = { kind: 'individual', mapping: { name: 0, whatsapp: 3, email: 4 } };
    await store({ name: 'Omar', kind: DirectoryKind.INDIVIDUAL });
    const { body: persons } = await preview(supervisor, ['Omar,,,,', 'Omar,,,,o@x.test', 'Omar,,,+97450000000,'], people);
    expect(persons.rows.map(({ status }: any) => status)).toEqual(['invalid', 'new', 'new']);
  });

  it('stores an import completely, once, and gives it out in turns', async () => {
    const known = await store({ name: 'Nile Co', notes: 'keep', owner_id: rep.id });
    const lines = ['Nile Co,مصر,Food,,A@B.test', 'One,قطر,,,', 'Two,مصر,,,', 'Three,مصر,,,', ',,,,x'];
    const decide = ({ status, matches }: any) =>
      status === 'invalid' ? { action: 'ignore' } : matches.length ? { action: 'update', record_id: matches[0].id } : create();
    const { body, status, send } = await load(supervisor, lines, decide, [supervisor.id, rep.id], { country: 'مصر' });
    expect([status, body]).toEqual([201, { created: 3, updated: 1, ignored: 1, assigned: 3 }]);
    const stored = await all();
    expect(stored.map(({ name, owner_id }) => [name, owner_id])).toEqual([
      ['Nile Co', supervisor.id], ['One', null], ['Two', rep.id], ['Three', supervisor.id],
    ]);
    expect(stored[0]).toMatchObject({ id: known.id, detail: 'Food', email: 'a@b.test', notes: 'keep', source_name: 'شركات.csv' });
    // The answer was lost, and the browser asks again.
    expect((await send()).body).toEqual(body);
    expect(await all()).toHaveLength(4);
  });

  it('stores nothing after a wrong or outdated decision', async () => {
    const known = await store({ name: 'Nile Co' });
    const update = { action: 'update', record_id: known.id };
    const attempt = async (lines: string[], decide: (row: any) => object, owners = [rep.id], fields = {}) =>
      (await load(admin, lines, decide, owners, fields)).status;
    expect(await attempt([',مصر,,,'], create)).toBe(400);
    expect(await attempt(['New,مصر,,,'], () => update)).toBe(400);
    expect(await attempt(['New,مصر,,,'], () => ({ action: 'nothing' }))).toBe(400);
    expect(await attempt(['New,مصر,,,'], create, [])).toBe(400);
    expect(await attempt(['New,مصر,,,'], create, [support.id])).toBe(400);
    expect(await attempt(['New,مصر,,,', 'More,مصر,,,'], create, [rep.id], { decisions: [{ row: 2, action: 'create' }] })).toBe(400);

    const { body: review } = await preview(admin, ['Fresh,مصر,,,']);
    await store({ name: 'Fresh' });
    const late = { kind: COMPANY, domain_id: domain.id, mapping, import_id: review.import_id, review: review.review, owner_ids: [rep.id], decisions: [{ row: 2, action: 'create' }] };
    expect((await post('imports', admin, form(`${header}\nFresh,مصر,,,`, late))).status).toBe(409);
    expect((await post('imports', admin, form(`${header}\nFresh,مصر,,,`, { ...late, import_id: new Types.ObjectId().toHexString(), review: 'x' }))).status).toBe(409);
    expect((await all()).map(({ name }) => name)).toEqual(['Nile Co', 'Fresh']);
  });
});
