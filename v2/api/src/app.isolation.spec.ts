import { startTestApp } from '../test/support/app';
import { fillCompany } from '../test/support/company';
import { addressesOf, SEARCHES } from '../test/support/lists';
import { runAsSystem } from './database';
import { entities } from './database/entity';

type Company = Awaited<ReturnType<typeof fillCompany>>;

/** Which record of the other company the ID in a path stands for. */
const recordOf = (path: string, parameter: string): string => {
  if (parameter === 'serviceId') return 'services';
  if (parameter === 'userId') return 'users';
  if (parameter === 'customerId') return 'customers';
  if (path.endsWith('/link') && path.startsWith('/emails/')) return 'waitingEmail';
  if (path.startsWith('/inbox/messages')) return 'messages';
  if (path.startsWith('/inbox/')) return 'conversations';
  if (path.startsWith('/team-chat/messages')) return 'chatMessage';
  if (path.startsWith('/team-chat/')) return 'chat';
  if (path.startsWith('/whatsapp/')) return 'accounts';
  return path.split('/')[1];
};

/** Lists and reports in which a filled company finds its own data. */
const listsWithData = [
  '/announcements',
  '/announcements/current',
  '/attendance/report',
  '/audit-logs/export',
  '/audit-logs/search',
  '/calendar/google',
  '/customers',
  '/customers/map-pins',
  '/customers/search',
  '/dashboard/summary',
  '/directory/search',
  '/domains',
  '/drive/google',
  '/drive/items',
  '/email-mailboxes',
  '/emails',
  '/emails/waiting',
  '/files/admin/all',
  '/files/admin/users-summary',
  '/files/my',
  '/inbox/conversations',
  '/inbox/labels',
  '/lead-distributions',
  '/lead-distributions/current',
  '/leads',
  '/leads/search',
  '/notifications/my-notifications',
  '/orders',
  '/orders/search',
  '/passwords',
  '/payments/search',
  '/performance/kpis',
  '/performance/leaderboard',
  '/service-reports',
  '/service-reports/options',
  '/service-reports/records?metric=leads',
  '/service-reports/records?metric=orders',
  '/tasks',
  '/team-chat/conversations',
  '/team-chat/members',
  '/tenants/settings',
  '/user-devices',
  '/user-devices/pending',
  '/users',
  '/whatsapp/accounts',
];

describe('two companies in one database', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let own: Company;
  let other: Company;

  beforeAll(async () => {
    api = await startTestApp();
    own = await fillCompany(api.db, 'OWNMARK');
    other = await fillCompany(api.db, 'FOREIGNMARK');
  });
  afterAll(() => api?.close());

  const everythingOf = (company: Company) =>
    runAsSystem(async () => {
      const all: Record<string, unknown[]> = {};
      for (const entity of entities) {
        const { model } = api.database.repository(entity);
        if (model.schema.path('tenant_id'))
          all[entity.name] = await model.find({ tenant_id: company.tenant_id }).lean().exec();
      }
      return JSON.stringify(all);
    });

  it('shows every list and report to its own company only', async () => {
    const lists: [string, string, object?][] = [
      ...api.routes.filter(({ method, path }) => method === 'GET' && !path.includes(':'))
        .flatMap(({ path }) => addressesOf(path)).map((path): [string, string] => ['GET', path]),
      ...SEARCHES.map(([path, body]): [string, string, object] => ['POST', path, body]),
    ];
    const failed: string[] = [];
    const leaked: string[] = [];
    const seen: string[] = [];
    for (const user of [own.admin, own.rep])
      await Promise.all(lists.map(async ([method, path, body]) => {
        const { status, text } = await api.request(method, path, user, body);
        if (status >= 500 || (status >= 400 && user === own.admin)) failed.push(`${status} ${method} ${path} ${text}`);
        if (text.includes('FOREIGNMARK') || text.includes(other.tenant_id)) leaked.push(path);
        if (text.includes('OWNMARK')) seen.push(path);
      }));
    expect(leaked).toEqual([]);
    expect(failed).toEqual([]);
    // Proves that the lists were not simply empty.
    expect([...new Set(seen)].sort()).toEqual(listsWithData);
  }, 90_000);

  it('refuses every route that names a record of the other company, and changes nothing there', async () => {
    const before = await everythingOf(other);
    const opened: string[] = [];
    for (const { method, path } of api.routes) {
      if (!/:\w*id\b/i.test(path)) continue;
      const target = path.replace(/:(\w+)/g, (_, parameter: string) => {
        const record = (other.records as Record<string, { id: string }>)[recordOf(path, parameter)];
        return record?.id ?? 'x';
      });
      const { status, text } = await api.request(method, target, own.admin, method === 'GET' ? undefined : {});
      if (status < 400 || status >= 500 || text.includes('FOREIGNMARK')) opened.push(`${status} ${method} ${path} ${text}`);
    }
    expect(opened).toEqual([]);
    expect(await everythingOf(other)).toBe(before);
  }, 90_000);

  it('refuses to link a record to one of the other company', async () => {
    const send = async (method: string, path: string, body: object) =>
      (await api.request(method, path, own.admin, body)).status;
    const { customers, users, leads, orders, services } = other.records;
    expect(await send('POST', '/leads', { customer_id: customers.id })).toBe(404);
    expect(await send('PATCH', `/leads/${own.records.leads.id}`, { assigned_to: users.id })).toBe(400);
    const item = { service_id: own.records.services.id, unit_price: 5 };
    const order = { customer_id: own.records.customers.id, items: [item] };
    expect(await send('POST', '/orders', { ...order, customer_id: customers.id })).toBeGreaterThanOrEqual(400);
    expect(await send('POST', '/orders', { ...order, lead_id: leads.id })).toBeGreaterThanOrEqual(400);
    expect(await send('POST', '/orders', { ...order, assigned_to: users.id })).toBeGreaterThanOrEqual(400);
    expect(await send('POST', '/orders', { ...order, renewal_of: orders.id })).toBeGreaterThanOrEqual(400);
    expect(await send('POST', '/orders', { ...order, items: [{ ...item, service_id: services.id }] })).toBe(400);
    expect(await send('POST', '/orders', order)).toBe(201);
  });

  it('never sends password hashes', async () => {
    for (const path of ['/users', '/users/supervisors', '/leads', '/orders', '/team-chat/conversations'])
      expect((await api.request('GET', path, own.admin)).text).not.toMatch(/password_hash|refresh_token/);
  });
});
