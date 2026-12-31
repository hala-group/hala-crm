import { hash } from 'bcryptjs';
import { UserRole } from '../src/modules/users/entities/user.entity';
import { startTestApp } from './support/app';

describe('from sign-in to a sold order', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    api = await startTestApp();
  });
  afterAll(() => api?.close());

  it('signs in, sells to a lead and shows the sale in the reports', async () => {
    const { id: tenantId } = await api.db.tenant();
    const password = 'only-for-this-test';
    const { email } = await api.db.user(tenantId, {
      role: UserRole.ADMIN,
      email: 'e2e@example.test',
      password_hash: await hash(password, 4),
    });
    const rep = await api.db.user(tenantId); // joins the only domain of the company
    const [service, hosting] = [await api.db.service(tenantId), await api.db.service(tenantId)];

    expect((await api.request('GET', '/leads')).status).toBe(401);
    expect((await api.request('POST', '/auth/login', undefined, { email, password: 'wrong' })).status).toBe(401);
    const login = await api.request('POST', '/auth/login', undefined, { email, password });
    expect(login.status).toBe(201);
    expect(login.text).not.toContain('password_hash');

    const send = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(api.url + path, {
        method,
        headers: { authorization: `Bearer ${login.body.access_token}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(response.ok).toBe(true);
      return response.json();
    };
    const { data: lead } = await send('POST', '/leads', {
      customer: { name: 'Nour', phone: '+201001234567' },
      assigned_to: rep.id,
      source: 'whatsapp',
    });
    const order = await send('POST', '/orders', {
      customer_id: lead.customer_id,
      lead_id: lead.id,
      items: [{ service_id: service.id, unit_price: 100 }, { service_id: hosting.id, unit_price: 20 }],
      assigned_to: rep.id,
    });
    expect((await send('GET', `/orders/${order.id}`)).payments).toHaveLength(1);
    const { data: sold } = await send('GET', `/leads/${lead.id}`);
    expect(sold.interests.map(({ status }: { status: string }) => status)).toEqual(['ordered', 'ordered']);
    const pdf = await api.request('GET', `/orders/${order.id}/invoice`, rep);
    expect([pdf.status, pdf.text.slice(0, 5)]).toEqual([200, '%PDF-']);
    expect((await send('GET', '/dashboard/summary')).kpis).toMatchObject({ totalRevenue: 120, totalOrders: 1 });
    expect(await send('GET', '/performance/kpis')).toMatchObject({ leadsConverted: 1, conversionRate: 100 });
    expect((await api.request('POST', '/audit-logs/export', rep, {})).status).toBe(403);
  });
});
