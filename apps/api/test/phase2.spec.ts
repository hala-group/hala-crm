import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { AccountCommandService } from '../src/modules/whatsapp-accounts/account-command.service.js';
import { type INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { io, type Socket } from 'socket.io-client';
import { runInTenant } from '../src/common/tenant-context.js';
import { bootstrapTenant } from '../src/modules/tenants/bootstrap-tenant.js';
import { type TenantRecord } from '../src/modules/tenants/tenant.schema.js';
import { type RoleRecord } from '../src/modules/roles/role.schema.js';
import { type UserRecord } from '../src/modules/users/user.schema.js';
import { RedisBusService } from '../src/modules/access/redis-bus.service.js';
import { AccountCleanupService } from '../src/modules/whatsapp-accounts/account-cleanup.service.js';

interface LoginResult { accessToken: string }
interface AccountResult { _id: string; label: string }

describe('Phase 2 account and Socket isolation', () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let ownerToken: string;
  let readerToken: string;
  let foreignToken: string;
  let tenantId: string;
  let readerId: string;
  let accountId: string;
  let bus: RedisBusService;
  let cleanup: AccountCleanupService;
  const cleanupTasks: Parameters<AccountCleanupService['process']>[0][] = [];
  let baseUrl: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    process.env.MONGO_URI = mongo.getUri();
    process.env.FEATURE_FLAGS_JSON = JSON.stringify({ 'email-sync': { enabled: true }, reports: { enabled: true }, 'companies-import': { enabled: true }, 'individuals-import': { enabled: true } });
    process.env.ENCRYPTION_KEY_BASE64 = Buffer.alloc(32, 7).toString('base64');
    process.env.JWT_ACCESS_SECRET = 'phase2-test-access-secret-that-is-long-enough';
    process.env.JWT_REFRESH_SECRET = 'phase2-test-refresh-secret-that-is-long-enough';
    const { AppModule } = await import('../src/app.module.js');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AccountCommandService).useValue({ send: vi.fn(async () => {}), waitUntilStopped: vi.fn(async () => true) }).compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    cleanup = module.get(AccountCleanupService);
    Reflect.set(cleanup, 'queue', { close: vi.fn(async () => {}),
      add: vi.fn(async (_name: string, task: Parameters<AccountCleanupService['process']>[0]) => { cleanupTasks.push(task); }) });
    await app.listen(0);
    const address = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
    bus = module.get(RedisBusService);
    const tenants = module.get<Model<TenantRecord>>(getModelToken('Tenant'));
    const roles = module.get<Model<RoleRecord>>(getModelToken('Role'));
    const users = module.get<Model<UserRecord>>(getModelToken('User'));
    tenantId = await bootstrapTenant({ tenants, roles, users }, {
      slug: 'phase-two', name: 'Phase Two', ownerEmail: 'owner@two.test', ownerPassword: 'test-password-123'
    });
    await bootstrapTenant({ tenants, roles, users }, {
      slug: 'other-tenant', name: 'Other Tenant', ownerEmail: 'owner@other.test', ownerPassword: 'test-password-123'
    });
    readerId = await runInTenant(tenantId, async () => {
      const role = await roles.create({ tenantId, name: 'Number Reader', permissions: ['accounts:read', 'accounts:connect', 'companies:read'], isSystem: false });
      const user = await users.create({ tenantId, email: 'reader@two.test', name: 'Reader', status: 'active', roleId: role._id,
        passwordHash: (await users.findOne({ email: 'owner@two.test' }).select('+passwordHash'))?.passwordHash });
      return user._id.toString();
    });
    const login = async (tenantSlug: string, email: string) => {
      const response = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ tenantSlug, email, password: 'test-password-123' });
      expect(response.status).toBe(201);
      return (response.body as LoginResult).accessToken;
    };
    ownerToken = await login('phase-two', 'owner@two.test');
    readerToken = await login('phase-two', 'reader@two.test');
    foreignToken = await login('other-tenant', 'owner@other.test');
  }, 180_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await app?.close();
    await mongo?.stop();
  });

  it('creates 20 numbers with no code limit and hides all from a non-member', async () => {
    for (let i = 0; i < 20; i++) {
      const response = await request(app.getHttpServer()).post('/api/v1/whatsapp/accounts')
        .set('Authorization', `Bearer ${ownerToken}`).send({ label: `Number ${i}` });
      expect(response.status).toBe(201);
      if (i === 0) accountId = (response.body as AccountResult)._id;
    }
    const ownerList = await request(app.getHttpServer()).get('/api/v1/whatsapp/accounts').set('Authorization', `Bearer ${ownerToken}`);
    const readerList = await request(app.getHttpServer()).get('/api/v1/whatsapp/accounts').set('Authorization', `Bearer ${readerToken}`);
    const foreignList = await request(app.getHttpServer()).get('/api/v1/whatsapp/accounts').set('Authorization', `Bearer ${foreignToken}`);
    expect((ownerList.body as AccountResult[])).toHaveLength(20);
    expect(readerList.body).toEqual([]);
    expect(foreignList.body).toEqual([]);
    const hidden = await request(app.getHttpServer()).get(`/api/v1/whatsapp/accounts/${accountId}`).set('Authorization', `Bearer ${readerToken}`);
    expect(hidden.status).toBe(404);
    const crossTenant = await request(app.getHttpServer()).get(`/api/v1/whatsapp/accounts/${accountId}`).set('Authorization', `Bearer ${foreignToken}`);
    expect(crossTenant.status).toBe(404);
  });

  it('prevents reconnect and cleanup while disabled and preserves isolation', async () => {
    const api = request(app.getHttpServer());
    const url = `/api/v1/whatsapp/accounts/${accountId}`;
    const auth = { Authorization: `Bearer ${ownerToken}` };
    await api.post(url + '/disable').set('Authorization', `Bearer ${readerToken}`).expect(403);
    await api.post(url + '/disable').set('Authorization', `Bearer ${foreignToken}`).expect(404);
    expect((await api.post(url + '/disable').set(auth).expect(201)).body).toMatchObject({ isDisabled: true });
    await api.post(url + '/connect').set(auth).expect(409);
    await api.delete(url + '/chats').set(auth).send({ confirm: true }).expect(409);
    expect(cleanupTasks).toHaveLength(0);
    expect((await api.post(url + '/enable').set(auth).expect(201)).body)
      .toMatchObject({ isDisabled: false, desiredState: 'disconnected' });
  });

  it('keeps mailbox credentials private and requires fresh credentials for changed destinations', async () => {
    const api = request(app.getHttpServer());
    const url = '/api/v1/emails/mailbox';
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const settings = { host: 'imap.example.test', smtpHost: 'smtp.example.test', username: 'user',
      fromAddress: 'user@example.test', enabled: false };
    const saved = await api.put(url).set(auth).send({ ...settings, password: 'fixture-secret' }).expect(200);
    expect(saved.body).toMatchObject({ configured: true, enabled: false });
    expect(saved.text).not.toMatch(/password|fixture-secret/i);
    await api.put(url).set(auth).send({ ...settings, smtpHost: 'other.example.test' }).expect(400);
    await api.put(url).set(auth).send({ ...settings, imapPort: 994 }).expect(400);
    expect((await api.get(url).set('Authorization', `Bearer ${foreignToken}`).expect(200)).body)
      .toMatchObject({ configured: false });
  });

  it('rejects malformed CSV and commits a valid company once across retries', async () => {
    const preview = (csv: string) => request(app.getHttpServer()).post('/api/v1/companies/imports/preview')
      .set('Authorization', `Bearer ${ownerToken}`).field('accountId', accountId)
      .field('mapping', JSON.stringify({ companyName: 0, country: 1, whatsapp: 2 }))
      .attach('file', Buffer.from(csv), 'companies.csv');
    const csv = 'Company,Country,WhatsApp\nExample,Egypt,+201000000001';
    const batch = (await preview(csv).expect(201)).body as { batchId: string; rows: { rowNumber: number }[] };
    expect(batch).toMatchObject({ counts: { total: 1, new: 1 } });
    await preview(csv + ',unexpected').expect(400);
    const member = `/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`;
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const api = request(app.getHttpServer());
    await api.put(member).set(auth).send({ level: 'view' }).expect(200);
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await api.post(`/api/v1/companies/imports/${batch.batchId}/commit`).set(auth)
          .send({ decisions: [{ rowNumber: batch.rows[0]!.rowNumber, action: 'create' }],
            assignment: { ownerUserIds: [readerId] } }).expect(201);
        expect(result.body).toMatchObject({ status: 'committed', result: { created: 1 } });
      }
    } finally {
      await api.delete(member).set(auth);
    }
  });

  it('lists, filters and bulk-assigns companies, rejects local numbers and audits assignment', async () => {
    const api = request(app.getHttpServer());
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const member = `/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`;
    await api.put(member).set(auth).send({ level: 'view' }).expect(200);
    try {
      const csv = 'Company,Country,WhatsApp\nBulk A,Kuwait,96550000001\nBulk B,Kuwait,+96550000002\nLocal,Kuwait,050000003';
      const batch = (await api.post('/api/v1/companies/imports/preview').set(auth).field('accountId', accountId)
        .field('mapping', JSON.stringify({ companyName: 0, country: 1, whatsapp: 2 }))
        .attach('file', Buffer.from(csv), 'bulk.csv').expect(201)).body as { batchId: string };
      expect(batch).toMatchObject({ counts: { total: 3, new: 2, invalid: 1 } });
      await api.post(`/api/v1/companies/imports/${batch.batchId}/commit`).set(auth).send({ decisions: [
        { rowNumber: 2, action: 'create' }, { rowNumber: 3, action: 'create' }, { rowNumber: 4, action: 'ignore' }],
      assignment: { ownerUserIds: [readerId], country: 'Nowhere' } }).expect(201);
      const list = () => api.get('/api/v1/companies').set(auth).query({ accountId, country: 'kuwait', owner: 'unassigned' }).expect(200);
      expect((await list()).body).toMatchObject({ total: 2, items: [{ sourceName: 'bulk.csv', canStartChat: true }, {}] });
      expect((await api.post('/api/v1/companies/assign').set(auth)
        .send({ accountId, filter: { country: 'Kuwait' }, ownerUserIds: [readerId] }).expect(201)).body).toEqual({ assigned: 2 });
      expect((await list()).body).toMatchObject({ total: 0 });
      const audit = await api.get('/api/v1/audit-logs').set(auth).query({ category: 'assignments' }).expect(200);
      expect(audit.body).toMatchObject({ items: [{ action: 'company.assign', meta: { count: 2 } }] });
    } finally {
      await api.delete(member).set(auth);
    }
  });

  it('keeps individuals behind their own permission and imports them over HTTP', async () => {
    const api = request(app.getHttpServer());
    const auth = { Authorization: `Bearer ${ownerToken}` };
    const csv = 'Name,Phone\nHTTP Person,+201000000077';
    const mapping = JSON.stringify({ fullName: 0, whatsapp: 1 });
    const preview = (token: string, target = accountId) => api.post('/api/v1/individuals/imports/preview').set('Authorization', `Bearer ${token}`)
      .field('accountId', target).field('mapping', mapping).attach('file', Buffer.from(csv), 'people.csv');
    expect((await preview(ownerToken).expect(201)).body).toMatchObject({ counts: { total: 1, new: 1 } });
    // The reader's role allows companies only; the foreign tenant's owner has every permission but not this number.
    await preview(readerToken).expect(403);
    await api.get('/api/v1/individuals').set('Authorization', `Bearer ${readerToken}`).query({ accountId }).expect(403);
    for (const path of ['/api/v1/individuals', '/api/v1/individuals/assignees']) {
      await api.get(path).set('Authorization', `Bearer ${foreignToken}`).query({ accountId }).expect(404);
      await api.get(path).set(auth).query({ accountId }).expect(200);
    }
    await preview(foreignToken).expect(404);
  });

  it('counts only replies over 30 business minutes as late', async () => {
    await request(app.getHttpServer()).patch('/api/v1/reports/settings').set('Authorization', `Bearer ${ownerToken}`)
      .send({ holidays: [], weeklyHours: Array.from({ length: 7 }, (_, day) =>
        ({ day, enabled: true, start: '09:00', end: '17:00' })) }).expect(200);
    const messages = app.get<Model<unknown>>(getModelToken('Message')).collection;
    const start = Date.parse('2026-12-13T08:00:00Z');
    const rows = [10, 30, 50].flatMap(minutes => {
      const common = { tenantId: new Types.ObjectId(tenantId), accountId: new Types.ObjectId(accountId),
        conversationId: new Types.ObjectId(), contactId: new Types.ObjectId(), type: 'text' };
      return [
        { ...common, waMessageId: crypto.randomUUID(), timestamp: new Date(start), direction: 'in', status: 'delivered' },
        { ...common, waMessageId: crypto.randomUUID(), timestamp: new Date(start + minutes * 60000), direction: 'out',
          status: 'sent', sentByUserId: new Types.ObjectId(readerId) }
      ];
    });
    await messages.insertMany(rows);
    try {
      const result = await request(app.getHttpServer()).get('/api/v1/reports')
        .set('Authorization', `Bearer ${ownerToken}`).query({ accountId,
          from: '2026-12-13T00:00:00.000Z', to: '2026-12-14T00:00:00.000Z' }).expect(200);
      expect(result.body).toMatchObject({ totals: { answeredCycles: 3, averageFirstReplyMinutes: 30, lateReplies: 1 } });
    } finally {
      await messages.deleteMany({ tenantId: new Types.ObjectId(tenantId), accountId: new Types.ObjectId(accountId),
        waMessageId: { $in: rows.map(row => row.waMessageId) } });
    }
  });

  it('grants and revokes number access at query level', async () => {
    const grant = await request(app.getHttpServer()).put(`/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`)
      .set('Authorization', `Bearer ${ownerToken}`).send({ level: 'view' });
    expect(grant.status).toBe(200);
    const list = await request(app.getHttpServer()).get('/api/v1/whatsapp/accounts').set('Authorization', `Bearer ${readerToken}`);
    expect((list.body as AccountResult[]).map(account => account._id)).toEqual([accountId]);
    const denied = await request(app.getHttpServer()).post(`/api/v1/whatsapp/accounts/${accountId}/connect`)
      .set('Authorization', `Bearer ${readerToken}`);
    expect(denied.status).toBe(404);
    const promote = await request(app.getHttpServer()).put(`/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`)
      .set('Authorization', `Bearer ${ownerToken}`).send({ level: 'manage' });
    expect(promote.status).toBe(200);
    const allowed = await request(app.getHttpServer()).post(`/api/v1/whatsapp/accounts/${accountId}/connect`)
      .set('Authorization', `Bearer ${readerToken}`);
    expect(allowed.status).toBe(201);
    await request(app.getHttpServer()).put(`/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`)
      .set('Authorization', `Bearer ${ownerToken}`).send({ level: 'view' });
    const me = await request(app.getHttpServer()).get('/api/v1/me').set('Authorization', `Bearer ${readerToken}`);
    expect((me.body as { accountMemberships: unknown[] }).accountMemberships).toHaveLength(1);
    const revoke = await request(app.getHttpServer()).delete(`/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(revoke.status).toBe(200);
    const after = await request(app.getHttpServer()).get('/api/v1/whatsapp/accounts').set('Authorization', `Bearer ${readerToken}`);
    expect(after.body).toEqual([]);
  });

  it('changes Socket rooms immediately and sends QR only to managers', async () => {
    const connect = async (token: string): Promise<Socket> => {
      const socket = io(`${baseUrl}/realtime`, { auth: { token }, transports: ['websocket'], reconnection: false });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('ready', resolve);
        socket.once('connect_error', reject);
        setTimeout(() => reject(new Error('Socket ready timeout')), 5000);
      });
      return socket;
    };
    const owner = await connect(ownerToken);
    const reader = await connect(readerToken);
    const foreign = await connect(foreignToken);
    const readerStatus: string[] = [];
    const readerQr: string[] = [];
    const ownerQr: string[] = [];
    const foreignStatus: string[] = [];
    reader.on('account:status', (event: { accountId: string }) => readerStatus.push(event.accountId));
    reader.on('account:qr', (event: { accountId: string }) => readerQr.push(event.accountId));
    owner.on('account:qr', (event: { accountId: string }) => ownerQr.push(event.accountId));
    foreign.on('account:status', (event: { accountId: string }) => foreignStatus.push(event.accountId));

    await bus.publish({ type: 'wa.connection', accountId, tenantId, status: 'connecting' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(readerStatus).toEqual([]);
    expect(foreignStatus).toEqual([]);

    const changed = new Promise<void>(resolve => reader.once('access:updated', () => resolve()));
    await request(app.getHttpServer()).put(`/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`)
      .set('Authorization', `Bearer ${ownerToken}`).send({ level: 'view' });
    await changed;
    await bus.publish({ type: 'wa.qr', accountId, tenantId, qr: 'secret-qr' });
    await bus.publish({ type: 'wa.connection', accountId, tenantId, status: 'connected' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(ownerQr).toEqual([accountId]);
    expect(readerQr).toEqual([]);
    expect(readerStatus).toEqual([accountId]);
    expect(foreignStatus).toEqual([]);

    const revoked = new Promise<void>(resolve => reader.once('access:updated', () => resolve()));
    await request(app.getHttpServer()).delete(`/api/v1/whatsapp/accounts/${accountId}/members/${readerId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    await revoked;
    await bus.publish({ type: 'wa.connection', accountId, tenantId, status: 'disconnected' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(readerStatus).toEqual([accountId]);
    expect(foreignStatus).toEqual([]);
  }, 20_000);

  it('removes deleted numbers from rooms and lists', async () => {
    const owner = sockets[0]!;
    const updated = new Promise<void>(resolve => owner.once('access:updated', () => resolve()));
    const response = await request(app.getHttpServer()).delete(`/api/v1/whatsapp/accounts/${accountId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(response.status).toBe(202);
    expect(response.body.accepted).toBe(true);
    await cleanup.process(cleanupTasks[0]!);
    await updated;
    const list = await request(app.getHttpServer()).get('/api/v1/whatsapp/accounts').set('Authorization', `Bearer ${ownerToken}`);
    expect((list.body as AccountResult[])).toHaveLength(19);
    const received: string[] = [];
    owner.on('account:status', (event: { accountId: string }) => received.push(event.accountId));
    await bus.publish({ type: 'wa.connection', accountId, tenantId, status: 'disconnected' });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(received).toEqual([]);
  });
});
