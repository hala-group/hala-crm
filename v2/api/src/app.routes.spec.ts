import { startTestApp } from '../test/support/app';

/** The only routes that may open without a session. A new one must be added here on purpose. */
const publicRoutes = [
  'GET /',
  'GET /domains/images/:name',
  'GET /health',
  'GET /tenants/logos/:name',
  'POST /auth/login',
];

describe('the whole application', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  beforeAll(async () => {
    api = await startTestApp();
  });
  afterAll(() => api?.close());

  it('starts, and reports that the database answers', async () => {
    const { status, body } = await api.request('GET', '/health');
    expect(status).toBe(200);
    expect(body.info.database.status).toBe('up');
  });

  it('refuses every route without a session, except the listed ones', async () => {
    expect(api.routes.length).toBeGreaterThan(50);
    const open: string[] = [];
    for (const { method, path } of api.routes) {
      const response = await fetch(api.url + path.replace(/:\w+/g, 'x'), {
        method,
        headers: { 'x-tenant-id': 'tenant-a' },
      });
      const isLogin = `${method} ${path}` === 'POST /auth/login';
      if (response.status !== 401 || isLogin) open.push(`${method} ${path}`);
    }
    expect(open.sort()).toEqual(publicRoutes);
  });

  it('limits repeated sign-in attempts for one email without blocking another', async () => {
    const login = async (email: string) =>
      (await api.request('POST', '/auth/login', undefined, { email, password: 'wrong-password' })).status;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push(await login('one@example.com'));
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    expect(await login('two@example.com')).toBe(401);
  });
});
