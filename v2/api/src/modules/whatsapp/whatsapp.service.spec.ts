import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { runAsSystem } from '../../database';
import type { AuditLogService } from '../audit-log/audit-log.service';
import { Conversation } from '../inbox/entities/conversation.entity';
import { WhatsappAccount, WhatsAppAccountStatus, WhatsAppConnection } from './entities/whatsapp-account.entity';
import { WhatsappEngineHeartbeat } from './entities/whatsapp-engine.entities';
import { WhatsappService } from './whatsapp.service';

describe('WhatsApp numbers', () => {
  let db: TestDatabase;
  let service: WhatsappService;
  let tenant_id: string;
  let domain_id: string;
  const audit = { log: vi.fn(async () => null) };

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new WhatsappService(
      db.repository(WhatsappAccount), db.repository(Conversation), db.repository(WhatsappEngineHeartbeat), db.domains,
      audit as unknown as AuditLogService,
    );
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    tenant_id = (await db.tenant()).id;
    domain_id = (await db.mainDomain(tenant_id)).id;
  });
  afterAll(() => db?.close());

  const add = (values: Partial<WhatsappAccount> = {}) => db.save(WhatsappAccount, { tenant_id, domain_id, name: 'N', ...values });
  const read = (id: string) => db.repository(WhatsappAccount).findOne({ where: { id, tenant_id } });

  it('keeps one default number for each domain', async () => {
    const first = await service.createAccount(tenant_id, { name: ' One ', is_default: true }, 'u');
    expect(first).toMatchObject({ name: 'One', connection: 'unlinked', phone_number: null, is_default: true });
    const elsewhere = await add({ domain_id: (await db.domain(tenant_id)).id, is_default: true });
    await service.createAccount(tenant_id, { name: 'Two', is_default: true, domain_id }, 'u');
    expect((await read(first.id))!.is_default).toBe(false);
    expect((await read(elsewhere.id))!.is_default).toBe(true);
  });

  it('asks the engine to link and unlink, records who did it, and shows the code only there', async () => {
    const { id } = await add();
    await service.link(tenant_id, id, 'u1');
    await service.link(tenant_id, id, 'u1'); // pressed twice
    expect(await read(id)).toMatchObject({ connection: 'linking' });
    expect(audit.log).toHaveBeenCalledTimes(1);
    await db.repository(WhatsappAccount).update({ id, tenant_id }, { qr: 'CODE' });
    expect(await service.getLink(tenant_id, id)).toMatchObject({ connection: 'linking', qr: 'CODE', engine_running: false });
    expect(JSON.stringify(await service.getAccounts(tenant_id))).not.toContain('CODE');
    expect(JSON.stringify(await service.updateAccount(tenant_id, id, { name: 'M' }, 'u1'))).not.toContain('CODE');

    await expect(service.deleteAccount(tenant_id, id, 'u1')).rejects.toThrow('افصل الرقم');
    await service.unlink(tenant_id, id, 'u1');
    expect(await read(id)).toMatchObject({ connection: 'unlinking', qr: null });
    await expect(service.link(tenant_id, id, 'u1')).rejects.toThrow('جاري فصل');
    await service.unlink(tenant_id, id, 'u1');
    expect(await read(id)).toMatchObject({ connection: 'unlinking' });
  });

  it('does not link a stopped or already linked number', async () => {
    const stopped = await add({ status: WhatsAppAccountStatus.INACTIVE });
    await expect(service.link(tenant_id, stopped.id, 'u')).rejects.toThrow('فعّل');
    const linked = await add({ connection: WhatsAppConnection.CONNECTED });
    await expect(service.link(tenant_id, linked.id, 'u')).rejects.toThrow('مرتبط بالفعل');
  });

  it('knows whether an engine is running', async () => {
    const engines = db.repository(WhatsappEngineHeartbeat);
    const beat = (age: number) => runAsSystem(async () => await engines.model.updateOne(
      { worker_id: 'w' }, { $set: { seen_at: new Date(Date.now() - age) } }, { upsert: true }));
    await beat(60_000);
    expect(await service.isEngineRunning()).toBe(false);
    await beat(5_000);
    expect(await service.isEngineRunning()).toBe(true);
  });

  it('starts conversations from a linked number only, the default one first', async () => {
    const start = (id?: string) => service.accountToStartFrom(tenant_id, id).then((account) => account.id);
    const unlinked = await add({ is_default: true });
    await expect(start()).rejects.toThrow('لا يوجد');
    await expect(start(unlinked.id)).rejects.toThrow('غير مرتبط');
    const one = await add({ connection: WhatsAppConnection.CONNECTED });
    expect(await start()).toBe(one.id);
    const two = await add({ connection: WhatsAppConnection.RECONNECTING });
    await expect(start()).rejects.toThrow('اختيار');
    expect(await start(two.id)).toBe(two.id);
    await db.repository(WhatsappAccount).update({ id: two.id, tenant_id }, { is_default: true });
    expect(await start()).toBe(two.id);
  });
});
