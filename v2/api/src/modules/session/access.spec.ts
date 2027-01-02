import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '../../database';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../common/filters/global-exception.filter';
import { LoggingInterceptor } from '../../common/interceptors/logging.interceptor';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { InboxGateway } from '../inbox/inbox.gateway';
import { PaymentsController } from '../payments/payments.controller';
import { PaymentsService } from '../payments/payments.service';
import { TeamConversation } from '../team-chat/entities/team-conversation.entity';
import { TeamChatGateway } from '../team-chat/team-chat.gateway';
import { User } from '../users/entities/user.entity';
import { SessionService } from './session.service';

const secret = 'test-secret-that-is-longer-than-32-characters';
const users = [
  { id: 'admin-a', tenant_id: 'tenant-a', role: 'admin', is_active: true, email: 'a@test' },
  { id: 'rep-a', tenant_id: 'tenant-a', role: 'sales_rep', is_active: true, email: 'r@test' },
  { id: 'former-a', tenant_id: 'tenant-a', role: 'sales_supervisor', is_active: true, email: 'f@test' },
  { id: 'outsider-a', tenant_id: 'tenant-a', role: 'sales_rep', is_active: true, email: 'o@test' },
  { id: 'disabled-a', tenant_id: 'tenant-a', role: 'admin', is_active: false, email: 'd@test' },
  { id: 'admin-b', tenant_id: 'tenant-b', role: 'admin', is_active: true, email: 'b@test' },
];
const conversation = {
  id: 'conv-a', tenant_id: 'tenant-a', is_group: false, user1_id: 'admin-a', user2_id: 'rep-a',
};
const matches = (row: object, where: object) =>
  Object.entries(where).every(([key, value]) => (row as Record<string, unknown>)[key] === value);

describe('access without a verified session', () => {
  let app: INestApplication;
  let url: string;
  const sockets: Socket[] = [];
  const jwt = new JwtService({ secret });
  const token = (id: string, claims: object = {}) => {
    const user = users.find((item) => item.id === id)!;
    return jwt.sign({ sub: id, tenantId: user.tenant_id, role: user.role, ...claims });
  };
  const payments = { search: vi.fn(async () => []), findOne: vi.fn(), updateStatus: vi.fn() };

  beforeAll(async () => {
    const config = { getOrThrow: () => secret, get: () => undefined };
    const module = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [
        Reflector,
        { provide: ConfigService, useValue: config },
        { provide: JwtService, useValue: jwt },
        { provide: getRepositoryToken(User), useValue: {
          findOne: async ({ where }: { where: object }) => users.find((user) => matches(user, where)) ?? null,
        } },
        { provide: getRepositoryToken(TeamConversation), useValue: {
          findOne: async ({ where }: { where: { id: string } }) => {
            if (where.id === 'broken') throw new Error('database unavailable');
            return matches(conversation, where) ? conversation : null;
          },
        } },
        { provide: getRepositoryToken(DomainMember), useValue: { find: async () => [] } },
        SessionService, JwtStrategy, InboxGateway, TeamChatGateway,
        { provide: PaymentsService, useValue: payments },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
        { provide: APP_FILTER, useClass: GlobalExceptionFilter },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new IoAdapter(app));
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
    vi.clearAllMocks();
  });
  afterAll(async () => app.close());

  const connect = (namespace: string, auth: object, query: Record<string, string> = {}) =>
    new Promise<Socket>((resolve, reject) => {
      const socket = io(`${url}${namespace}`, { auth, query, transports: ['websocket'], forceNew: true, reconnection: false });
      sockets.push(socket);
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  /** Collects events, then waits for a later event on the same socket so that absence is proven, not timed. */
  const received = (socket: Socket, event: string) => {
    const items: unknown[] = [];
    socket.on(event, (item) => items.push(item));
    return items;
  };
  const once = (socket: Socket, event: string) => new Promise((resolve) => socket.once(event, resolve));

  it('rejects payments when only a tenant header is sent', async () => {
    for (const header of ['x-tenant-id', 'tenant-id']) {
      await request(url).post('/payments/search').set(header, 'tenant-a').send({}).expect(401);
      await request(url).patch('/payments/1/status').set(header, 'tenant-a').send({ status: 'refunded' }).expect(401);
    }
    expect(payments.search).not.toHaveBeenCalled();
    expect(payments.updateStatus).not.toHaveBeenCalled();
  });

  it('uses the tenant of the session even when another tenant header is sent', async () => {
    await request(url).post('/payments/search').set('x-tenant-id', 'tenant-b')
      .auth(token('admin-a'), { type: 'bearer' }).send({}).expect(201);
    expect(payments.search).toHaveBeenCalledWith('tenant-a', expect.anything(), expect.objectContaining({ id: 'admin-a' }));
  });

  it('gives a role that no longer exists the rights of a sales employee', async () => {
    const user = await app.get(SessionService).fromPayload({ sub: 'former-a', tenantId: 'tenant-a' });
    expect(user?.role).toBe('sales_rep');
    await request(url).post('/payments/search').auth(token('former-a'), { type: 'bearer' }).send({}).expect(403);
  });

  it('takes the role from the database, not the token', async () => {
    await request(url).post('/payments/search')
      .auth(token('rep-a', { role: 'admin' }), { type: 'bearer' }).send({}).expect(403);
  });

  it('rejects disabled users, mismatched tenants and tokens signed with the old default secret', async () => {
    const forged = new JwtService({ secret: 'super-secret-jwt-key' }).sign({ sub: 'admin-a', tenantId: 'tenant-a' });
    for (const bad of [token('disabled-a'), token('admin-a', { tenantId: 'tenant-b' }), forged]) {
      await request(url).post('/payments/search').auth(bad, { type: 'bearer' }).send({}).expect(401);
      await expect(connect('/inbox', { token: bad })).rejects.toThrow('Unauthorized');
    }
  });

  it.each(['/inbox', '/team-chat'])('refuses %s sockets that only claim an identity', async (namespace) => {
    const claim = { tenantId: 'tenant-a', userId: 'admin-a' };
    await expect(connect(namespace, claim, claim)).rejects.toThrow('Unauthorized');
  });

  it('sends inbox events only to the tenant of the token', async () => {
    const own = await connect('/inbox', { token: token('admin-a') });
    const other = await connect('/inbox', { token: token('admin-b'), tenantId: 'tenant-a' }, { tenantId: 'tenant-a' });
    const leaked = received(other, 'new_message');
    const gateway = app.get(InboxGateway);
    const arrived = once(own, 'new_message');
    gateway.emitNewMessage(
      { tenant_id: 'tenant-a', domain_id: 'domain-a', whatsapp_account_id: 'number-a' },
      { id: 'm1' } as never,
    );
    await arrived;
    const marker = once(other, 'lead_reminder');
    gateway.emitLeadReminder(['admin-b'], {});
    await marker;
    expect(leaked).toEqual([]);
  });

  it('lets only members join a team conversation or signal typing in it', async () => {
    const member = await connect('/team-chat', { token: token('rep-a') });
    const outsider = await connect('/team-chat', { token: token('outsider-a') });
    const leaked = received(outsider, 'new_team_message');
    const typing = received(member, 'user_typing');
    outsider.emit('join_conversation', { conversationId: 'conv-a' });
    outsider.emit('typing', { conversationId: 'conv-a', targetUserId: 'rep-a', isTyping: true });
    // A failing message must not stop later ones.
    member.emit('join_conversation', { conversationId: 'broken' });
    member.emit('join_conversation', { conversationId: 'conv-a' });
    const gateway = app.get(TeamChatGateway);
    await vi.waitFor(() => expect(gateway.server.adapter.rooms.get('conv_conv-a')?.size).toBe(1));

    const marker = once(outsider, 'incoming_team_message');
    gateway.emitNewTeamMessage('tenant-a', 'conv-a', { id: 'm1' }, 'outsider-a');
    await marker;
    expect(leaked).toEqual([]);

    const admin = await connect('/team-chat', { token: token('admin-a') });
    admin.emit('typing', { conversationId: 'conv-a', targetUserId: 'rep-a', isTyping: true });
    await vi.waitFor(() => expect(typing).toHaveLength(1));
    expect(typing[0]).toMatchObject({ userId: 'admin-a' });
  });
});
