import { randomBytes } from 'node:crypto';
import { startTestApp } from '../test/support/app';
import { runAsSystem } from './database';
import { AuditLog } from './modules/audit-log/entities/audit-log.entity';
import { AuditLogService } from './modules/audit-log/audit-log.service';
import { SharedPassword } from './modules/passwords/entities/password.entities';
import { User, UserRole } from './modules/users/entities/user.entity';

describe('what administrators give to some employees', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let admin: User;
  let inDomain: User;
  let second: User;
  let other: User;
  let domain_id: string;
  const key = process.env.WHATSAPP_ENCRYPTION_KEY;

  beforeAll(async () => {
    process.env.WHATSAPP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    api = await startTestApp();
    const tenant_id = (await api.db.tenant()).id;
    admin = await api.db.user(tenant_id, { role: UserRole.ADMIN });
    inDomain = await api.db.user(tenant_id, { name: 'Member' }, false);
    second = await api.db.user(tenant_id, { name: 'Second' }, false);
    other = await api.db.user(tenant_id, { name: 'Other' }, false);
    domain_id = (await api.db.domain(tenant_id)).id;
    await api.db.member(tenant_id, domain_id, inDomain.id);
  });
  afterAll(async () => {
    await api?.close();
    if (key === undefined) delete process.env.WHATSAPP_ENCRYPTION_KEY;
    else process.env.WHATSAPP_ENCRYPTION_KEY = key;
  });

  const send = async (method: string, path: string, user: User, body?: object) => api.request(method, path, user, body);
  /** The names of those, among all users, who find `id` in the list. */
  const finders = async (path: string, id: string) => {
    const found: string[] = [];
    for (const user of [inDomain, second, other])
      if ((await send('GET', path, user)).body.some((item: { id: string }) => item.id === id)) found.push(user.name);
    return found;
  };

  it('keeps the Google connections to administrators', async () => {
    for (const [method, path] of [
      ['GET', '/calendar/google'], ['POST', '/calendar/google/start'], ['POST', '/calendar/google/finish'], ['DELETE', '/calendar/google'],
      ['POST', '/drive/google/start'], ['DELETE', '/drive/google/contacts'],
    ] as const)
      expect((await send(method, path, inDomain, method === 'GET' ? undefined : {})).status).toBe(403);
  });

  it('lets only administrators write', async () => {
    for (const path of ['/announcements', '/passwords'])
      for (const [method, address] of [['POST', path], ['PUT', `${path}/${admin.id}`], ['DELETE', `${path}/${admin.id}`]])
        expect((await send(method, address, inDomain, {})).status).toBe(403);
    expect((await send('GET', '/announcements', inDomain)).status).toBe(403);
  });

  it('shows an announcement to those it is for, until it ends', async () => {
    const text = { title: 'عطلة', text: 'غداً عطلة' };
    expect((await send('POST', '/announcements', admin, text)).status).toBe(400);
    expect((await send('POST', '/announcements', admin, { ...text, user_ids: [domain_id] })).status).toBe(400);
    const { body: { id } } = await send('POST', '/announcements', admin, { ...text, domain_ids: [domain_id], user_ids: [second.id] });
    for (const role of ['tech_support', 'sales_supervisor'])
      expect((await send('POST', '/announcements', admin, { ...text, roles: [role] })).status).toBe(400);
    expect(await finders('/announcements/current', id)).toEqual(['Member', 'Second']);
    expect((await send('GET', '/announcements/current', admin)).body).toEqual([]);

    const notices = async (user: User) =>
      (await send('GET', '/notifications/my-notifications', user)).body.filter((n: { reference_id: string }) => n.reference_id === id);
    expect(await notices(inDomain)).toMatchObject([{ status: 'unread', description: 'عطلة' }]);
    expect(await notices(other)).toEqual([]);

    expect((await send('POST', `/announcements/${id}/read`, other)).status).toBe(404);
    for (let i = 0; i < 2; i++) expect((await send('POST', `/announcements/${id}/read`, inDomain)).status).toBe(200);
    expect(await notices(inDomain)).toMatchObject([{ status: 'read' }]);
    const recipients = async () => (await send('GET', '/announcements', admin)).body[0].recipients;
    expect(await recipients()).toEqual([
      { id: inDomain.id, name: 'Member', read_at: expect.any(String) }, { id: second.id, name: 'Second', read_at: null },
    ]);

    await send('PUT', `/announcements/${id}`, admin, { ...text, domain_ids: [domain_id], user_ids: [other.id] });
    expect(await finders('/announcements/current', id)).toEqual(['Member', 'Other']);
    expect([(await notices(second)).length, (await notices(other)).length, (await notices(inDomain)).length]).toEqual([0, 1, 1]);

    await send('PUT', `/announcements/${id}`, admin, { ...text, user_ids: [second.id, other.id] });
    expect(await finders('/announcements/current', id)).toEqual(['Second', 'Other']);

    await send('PUT', `/announcements/${id}`, admin, { ...text, roles: ['admin', 'sales_rep'] });
    expect(await finders('/announcements/current', id)).toEqual(['Member', 'Second', 'Other']);

    await send('PUT', `/announcements/${id}`, admin, { ...text, everyone: true, expires_at: new Date(Date.now() - 1000).toISOString() });
    expect(await finders('/announcements/current', id)).toEqual([]);
    expect((await send('POST', `/announcements/${id}/read`, other)).status).toBe(404);

    expect((await send('DELETE', `/announcements/${id}`, admin)).status).toBe(200);
    expect(await notices(inDomain)).toEqual([]);
  });

  it('gives a password only to those it is for, and logs every view', async () => {
    const sign = { name: 'انستجرام', url: 'https://instagram.com', username: 'hala', password: 'S3cret-one', notes: 'code 99' };
    expect((await send('POST', '/passwords', admin, { ...sign, url: 'javascript:alert(1)' })).status).toBe(400);
    const { body: { id } } = await send('POST', '/passwords', admin, { ...sign, domain_ids: [domain_id] });
    expect(await finders('/passwords', id)).toEqual(['Member']);

    const list = await send('GET', '/passwords', inDomain);
    expect(list.body).toEqual([{ id, name: 'انستجرام', url: sign.url, username: 'hala', has_notes: true, changed_at: expect.any(String) }]);
    for (const text of [list.text, (await send('GET', '/passwords', admin)).text]) expect(text).not.toMatch(/S3cret|code 99/);
    const stored = await runAsSystem(() => api.database.repository(SharedPassword).findOne({ where: { id } }));
    expect(JSON.stringify(stored)).not.toMatch(/S3cret|code 99/);

    const logged = async () => runAsSystem(() => api.database.repository(AuditLog).find({ where: { entity_id: id } }));
    expect((await send('POST', `/passwords/${id}/reveal`, other)).status).toBe(404);
    expect((await logged()).filter(({ action }) => action === 'VIEW')).toEqual([]);
    expect((await send('POST', `/passwords/${id}/reveal`, inDomain)).body).toEqual({ password: 'S3cret-one', notes: 'code 99' });
    expect((await logged()).filter(({ action }) => action === 'VIEW')).toMatchObject([{ user_id: inDomain.id, module: 'passwords' }]);
    expect(JSON.stringify(await logged())).not.toMatch(/S3cret|code 99/);

    const knownBy = async () => (await send('GET', '/passwords', admin)).body[0].known_by;
    const { password, notes, ...details } = sign;
    expect(await knownBy()).toEqual([]);
    await send('PUT', `/passwords/${id}`, admin, { ...details, user_ids: [other.id] });
    expect(await finders('/passwords', id)).toEqual(['Other']);
    expect((await send('POST', `/passwords/${id}/reveal`, inDomain)).status).toBe(404);
    expect(await knownBy()).toEqual(['Member']);
    expect((await send('POST', `/passwords/${id}/reveal`, other)).body).toEqual({ password, notes });
    await send('PUT', `/passwords/${id}`, admin, { ...details, user_ids: [other.id], password: 'S3cret-two', notes: null });
    expect(await knownBy()).toEqual([]);
    expect((await send('POST', `/passwords/${id}/reveal`, other)).body).toEqual({ password: 'S3cret-two', notes: null });
  });

  it('keeps the password back when the view cannot be logged', async () => {
    const { body: { id } } = await send('POST', '/passwords', admin, { name: 'x', password: 'S3cret' });
    const log = vi.spyOn(api.app.get(AuditLogService, { strict: false }), 'log').mockResolvedValue(null);
    const { status, text } = await send('POST', `/passwords/${id}/reveal`, admin);
    log.mockRestore();
    expect(status).toBe(503);
    expect(text).not.toContain('S3cret');
  });
});
