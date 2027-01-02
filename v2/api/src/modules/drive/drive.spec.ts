import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { googleDriveServer, ROOT } from '../../../test/support/google-drive';
import { runAsSystem, runAsTenant } from '../../database';
import type { AuditLogService } from '../audit-log/audit-log.service';
import type { SessionUser } from '../session/session.service';
import { User, UserRole } from '../users/entities/user.entity';
import { DriveConnectionService } from './drive-connection.service';
import { DriveSyncService, ROOT_NAME } from './drive-sync.service';
import { DriveService } from './drive.service';
import { DriveAccess, DriveConnection, type DriveGrant, DriveItem } from './entities/drive.entities';

const ORIGIN = 'http://localhost:4300';
const ACCOUNT = 'company@gmail.test';

describe('Google Drive', () => {
  let db: TestDatabase;
  let google: Awaited<ReturnType<typeof googleDriveServer>>;
  let connections: DriveConnectionService;
  let sync: DriveSyncService;
  let drive: DriveService;
  let logged: string[];
  let tenant_id: string;
  let admin: SessionUser;
  let sara: SessionUser;

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  beforeEach(async () => {
    google = await googleDriveServer();
    logged = [];
    const settings: Record<string, string> = {
      GOOGLE_DRIVE_CLIENT_ID: 'drive-id', GOOGLE_DRIVE_CLIENT_SECRET: 'drive-secret', WHATSAPP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    const config = { get: (name: string) => settings[name] } as unknown as ConfigService;
    const auditLog = { log: async (_: string, { description }: { description: string }) => void logged.push(description) } as unknown as AuditLogService;
    const client = google.client(config);
    const [connection, items] = [db.repository(DriveConnection), db.repository(DriveItem)];
    sync = new DriveSyncService(connection, items, client, config);
    connections = new DriveConnectionService(connection, client, sync, auditLog, config);
    drive = new DriveService(connection, items, db.repository(DriveAccess), db.repository(User), client, sync, auditLog);
    tenant_id = (await db.tenant()).id;
    admin = session(await db.user(tenant_id, { role: UserRole.ADMIN }));
    sara = session(await db.user(tenant_id));
  });
  afterEach(async () => {
    await google.close();
    await runAsSystem(async () => await db.repository(DriveConnection).model.deleteMany({}));
  });
  afterAll(() => db?.close());

  const session = ({ id, role }: User) => ({ id, role, tenant_id }) as SessionUser;
  const as = <R>(work: () => Promise<R>) => runAsTenant(tenant_id, work);
  const connection = () => as(() => db.repository(DriveConnection).findOne({ where: { tenant_id } }));
  const finish = (account = ACCOUNT) =>
    as(() => connections.finish(tenant_id, admin, account, new URL(connections.start(admin, ORIGIN).url).searchParams.get('state')!));
  const connect = async () => {
    await finish();
    await vi.waitFor(async () => expect(await connection()).toMatchObject({ lease_until: null, synced_at: expect.any(Date) }), 15_000);
  };
  const list = (user: SessionUser, folder?: string, search?: string) => as(() => drive.list(tenant_id, user, folder, search));
  /** The ID that the CRM gave something at Google. */
  const idOf = async ({ id }: { id: string }) => (await as(() => db.repository(DriveItem).findOne({ where: { tenant_id, drive_id: id } })))!.id;
  const names = async (user: SessionUser, folder?: { id: string }) => (await list(user, folder && (await idOf(folder)))).items.map(({ name }) => name);
  const allow = async (folder: { id: string }, grants: DriveGrant[] | null) => {
    const id = await idOf(folder);
    return as(() => drive.setAccess(tenant_id, admin, id, { is_inherited: !grants, grants: grants ?? [] }));
  };
  const textOf = async (user: SessionUser, file: { id: string }) => {
    const id = await idOf(file);
    const { name, type, stream } = await as(() => drive.open(tenant_id, user, id));
    return { name, type, text: Buffer.concat(await stream.toArray()).toString() };
  };
  const upload = (name: string, content = name) => ({ originalname: name, mimetype: 'text/plain', buffer: Buffer.from(content) });

  describe('the connection', () => {
    it('asks for the contacts only on request, and follows what the administrator allowed', async () => {
      const contacts = 'https://www.googleapis.com/auth/contacts';
      const scope = (url: string) => new URL(url).searchParams.get('scope');
      expect(scope(connections.start(admin, ORIGIN).url)).not.toContain(contacts);
      expect(scope(connections.start(admin, ORIGIN, true).url)).toContain(contacts);
      await connect();
      expect((await as(() => connections.status(tenant_id, admin))).connection!.contacts).toBeNull();
      google.state.withContacts = true;
      await connect();
      expect((await as(() => connections.status(tenant_id, admin))).connection!.contacts).toEqual({ problem: null, synced_at: null });
      expect((await as(() => connections.status(tenant_id, sara))).connection).not.toHaveProperty('contacts');
      expect((await as(() => connections.stopContacts(tenant_id, admin))).connection!.contacts).toBeNull();
      expect(logged).toEqual(expect.arrayContaining([expect.stringContaining('تشغيل إضافة العملاء'), expect.stringContaining('إيقاف إضافة العملاء')]));
    });

    it('asks for all files, with the OAuth client of its own, and keeps the permission secret', async () => {
      const url = new URL(connections.start(admin, ORIGIN).url);
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        client_id: 'drive-id', redirect_uri: `${ORIGIN}/files/google`, scope: 'openid email https://www.googleapis.com/auth/drive',
      });
      expect(() => connections.start(admin, 'https://elsewhere.test')).toThrow('غير مسموح');
      await connect();
      expect((await connection())!.refresh_token).not.toContain('refresh');
      expect((await as(() => connections.status(tenant_id, admin))).connection).toMatchObject({ google_email: ACCOUNT, is_listed: true, problem: null });
      expect(JSON.stringify(await as(() => connections.status(tenant_id, sara)))).not.toContain(ACCOUNT);
    });

    it('refuses a connection without the permission, begun by someone else, or to a second account', async () => {
      const state = new URL(connections.start(sara, ORIGIN).url).searchParams.get('state')!;
      await expect(as(() => connections.finish(tenant_id, admin, ACCOUNT, state))).rejects.toThrow('مستخدم آخر');
      google.state.withoutDrive = true;
      await expect(finish()).rejects.toThrow('إذن');
      google.state.withoutDrive = false;
      await connect();
      await expect(finish('other@gmail.test')).rejects.toThrow('افصله أولاً');
    });

    it('says when the permission is gone, and goes on after it is renewed', async () => {
      await connect();
      google.state.isRevoked = true;
      await sync.sync();
      expect(await connection()).toMatchObject({ problem: 'access' });
      google.add('later');
      await finish();
      await vi.waitFor(async () => expect(await names(admin, { id: ROOT })).toEqual(['later']), 15_000);
    });

    it('forgets the files when it is disconnected, and leaves them at Google', async () => {
      const file = google.add('stays');
      await connect();
      expect(await as(() => connections.disconnect(tenant_id, admin))).toEqual({ is_revoked: true });
      expect(await as(() => db.repository(DriveItem).count({ where: { tenant_id } }))).toBe(0);
      expect(google.files.get(file.id)).toMatchObject({ trashed: false });
      expect(google.state.isRevoked).toBe(true);
    });
  });

  describe('what happens at Google', () => {
    it('shows the whole Drive and what others shared', async () => {
      const contracts = google.folder('Contracts');
      const year = google.folder('2026', { parents: [contracts.id] });
      google.add('a.txt', { parents: [year.id] });
      google.add('root.txt');
      google.add('shared.txt', { parents: undefined });
      google.add('trash.txt', { trashed: true });
      await connect();
      expect(await names(admin)).toEqual([ROOT_NAME, 'shared.txt']);
      expect(await names(admin, { id: ROOT })).toEqual(['Contracts', 'root.txt']);
      const { path, items } = await list(admin, await idOf(year));
      expect(path.map(({ name }) => name)).toEqual([ROOT_NAME, 'Contracts', '2026']);
      expect(items).toMatchObject([{ name: 'a.txt', size: 5, can_open: true, can_delete: true, web_link: expect.any(String) }]);
    });

    it('follows new, renamed, moved, deleted and restored files', async () => {
      const [a, b] = [google.folder('A'), google.folder('B')];
      const inner = google.folder('inner', { parents: [a.id] });
      const file = google.add('old', { parents: [a.id] });
      google.add('deep', { parents: [inner.id] });
      const erased = google.add('erased');
      await connect();

      google.edit(file, { name: 'new', parents: [b.id] });
      google.edit(a, { trashed: true });
      google.erase(erased);
      google.add('added');
      await sync.sync();
      expect(await names(admin, { id: ROOT })).toEqual(['B', 'added']);
      expect(await names(admin, b)).toEqual(['new']);
      expect((await list(admin, undefined, 'deep')).items).toEqual([]);

      // Google reports only the folder, not what is in it.
      google.edit(a, { trashed: false });
      await sync.sync();
      expect(await names(admin, inner)).toEqual(['deep']);
    });

    it('lists everything again when Google no longer knows where it stopped', async () => {
      const gone = google.add('gone');
      await connect();
      google.files.delete(gone.id);
      google.add('found');
      google.forgetChanges();
      await sync.sync();
      await sync.sync();
      expect(await names(admin, { id: ROOT })).toEqual(['found']);
      expect(await connection()).toMatchObject({ problem: null, is_listed: true });
    });

    it('tries again after Google did not answer', async () => {
      await connect();
      google.add('late');
      google.state.fail = { status: 500, reason: 'backendError', match: '/changes' };
      await sync.sync();
      expect(await connection()).toMatchObject({ problem: 'connection', lease_until: null });
      await sync.sync();
      expect(await names(admin, { id: ROOT })).toEqual(['late']);
      expect(await connection()).toMatchObject({ problem: null });
    });
  });

  describe('what happens in the CRM', () => {
    it('makes, uploads, replaces, renames, moves and deletes at Google at once', async () => {
      await connect();
      const root = await idOf({ id: ROOT });
      const folder = await as(() => drive.createFolder(tenant_id, admin, root, ' عقود '));
      const other = await as(() => drive.createFolder(tenant_id, admin, root, 'other'));
      const [file] = await as(() => drive.upload(tenant_id, admin, folder.id, [upload('v1.txt', 'one')]));
      const stored = [...google.files.values()].find(({ name }) => name === 'v1.txt')!;
      expect(google.files.get(stored.parents![0])!.name).toBe('عقود');
      expect(await textOf(admin, stored)).toEqual({ name: 'v1.txt', type: 'text/plain', text: 'one' });

      const replaced = await as(() => drive.replace(tenant_id, admin, file.id, upload('x', 'two'), file.modified_at!.toISOString()));
      expect(stored).toMatchObject({ name: 'v1.txt', content: Buffer.from('two') });
      await as(() => drive.change(tenant_id, admin, file.id, { name: 'v2.txt', parent_id: other.id }));
      expect(stored.name).toBe('v2.txt');
      expect(google.files.get(stored.parents![0])!.name).toBe('other');
      expect((await list(admin, other.id)).items).toMatchObject([{ id: replaced.id, name: 'v2.txt' }]);

      await as(() => drive.remove(tenant_id, admin, other.id));
      expect([...google.files.values()].find(({ name }) => name === 'other')).toMatchObject({ trashed: true });
      expect((await list(admin, undefined, 'v2')).items).toEqual([]);
      await sync.sync();
      expect(await names(admin, { id: ROOT })).toEqual(['عقود']);
      expect(logged).toEqual(expect.arrayContaining([expect.stringContaining('سلة المهملات'), expect.stringContaining('نسخة جديدة')]));
    });

    it('does not write over a version that the user has not seen', async () => {
      const file = google.add('plan');
      await connect();
      const [seen] = (await list(admin, undefined, 'plan')).items;
      google.edit(file, { content: Buffer.from('newer') });
      await expect(as(() => drive.replace(tenant_id, admin, seen.id, upload('x'), seen.modified_at!.toISOString()))).rejects.toThrow('تغيّر الملف');
      expect(file.content.toString()).toBe('newer');
    });

    it('does not move a folder into itself, or touch the Drive itself', async () => {
      const outer = google.folder('outer');
      const inner = google.folder('inner', { parents: [outer.id] });
      await connect();
      const [root, from, to] = [await idOf({ id: ROOT }), await idOf(outer), await idOf(inner)];
      await expect(as(() => drive.change(tenant_id, admin, from, { parent_id: to }))).rejects.toThrow('إلى داخله');
      await expect(as(() => drive.remove(tenant_id, admin, root))).rejects.toThrow('صلاحية');
      await expect(as(() => drive.change(tenant_id, admin, root, { name: 'x' }))).rejects.toThrow('صلاحية');
    });

    it('sends documents of Google as PDF or Excel, and no others', async () => {
      const sheet = google.add('أسعار', { mimeType: 'application/vnd.google-apps.spreadsheet' });
      const form = google.add('form', { mimeType: 'application/vnd.google-apps.form' });
      await connect();
      expect(await textOf(admin, sheet)).toMatchObject({ name: 'أسعار.xlsx', text: expect.stringContaining('spreadsheetml') });
      await expect(textOf(admin, form)).rejects.toThrow('لا يمكن فتح');
    });

    it('explains what Google refuses', async () => {
      const file = google.add('locked');
      await connect();
      const id = await idOf(file);
      google.state.fail = { status: 403, reason: 'insufficientFilePermissions', match: 'PATCH' };
      await expect(as(() => drive.change(tenant_id, admin, id, { name: 'x' }))).rejects.toThrow('رفض Google');
      google.state.fail = { status: 403, reason: 'storageQuotaExceeded', match: 'PATCH' };
      await expect(as(() => drive.change(tenant_id, admin, id, { name: 'x' }))).rejects.toThrow('ممتلئة');
      google.erase(file);
      await expect(as(() => drive.change(tenant_id, admin, id, { name: 'x' }))).rejects.toThrow('لم يعد');
    });
  });

  describe('the access of folders', () => {
    /** sales / (offers / offer.txt), (salaries / pay.txt), sale.txt */
    const fill = async () => {
      const sales = google.folder('sales');
      const offers = google.folder('offers', { parents: [sales.id] });
      const salaries = google.folder('salaries', { parents: [sales.id] });
      const [sale, offer, pay] = [
        google.add('sale.txt', { parents: [sales.id] }), google.add('offer.txt', { parents: [offers.id] }), google.add('pay.txt', { parents: [salaries.id] }),
      ];
      google.add('shared.txt', { parents: undefined });
      await connect();
      return { sales, offers, salaries, sale, offer, pay };
    };

    it('shows employees nothing until an administrator allows it', async () => {
      const { sales, sale } = await fill();
      expect(await names(sara)).toEqual([]);
      expect((await list(sara, undefined, '.txt')).items).toEqual([]);
      await expect(names(sara, sales)).rejects.toThrow('غير موجود');
      await expect(textOf(sara, sale)).rejects.toThrow('غير موجود');
    });

    it('gives a folder with all below it, until one below has its own access', async () => {
      const { sales, offers, salaries, offer, pay } = await fill();
      await allow(sales, [{ role: UserRole.SALES_REP, level: 'view' }]);
      await allow(salaries, []);
      expect(await names(sara)).toEqual(['sales']);
      expect(await names(sara, sales)).toEqual(['offers', 'sale.txt']);
      // The folders above, and the links to Google, are not for employees.
      const { path, items } = await list(sara, await idOf(offers));
      expect(path.map(({ name }) => name)).toEqual(['sales', 'offers']);
      expect(items[0]).not.toHaveProperty('web_link');
      expect((await list(sara, undefined, '.txt')).items.map(({ name }) => name)).toEqual(['offer.txt', 'sale.txt']);
      expect(await textOf(sara, offer)).toMatchObject({ text: 'offer.txt' });
      await expect(textOf(sara, pay)).rejects.toThrow('غير موجود');

      const other = session(await db.user(tenant_id));
      await allow(sales, [{ user_id: sara.id, level: 'view' }]);
      expect(await names(other)).toEqual([]);
      await allow(salaries, [{ user_id: other.id, level: 'view' }]);
      expect(await names(other)).toEqual(['salaries']);
      await allow(salaries, null);
      expect(await names(other)).toEqual([]);
      expect(await names(sara, sales)).toContain('salaries');
    });

    it('follows a file that is moved at Google to a folder with other access', async () => {
      const { sales, salaries, sale } = await fill();
      await allow(sales, [{ user_id: sara.id, level: 'view' }]);
      await allow(salaries, []);
      google.edit(sale, { parents: [salaries.id] });
      await sync.sync();
      await expect(textOf(sara, sale)).rejects.toThrow('غير موجود');
    });

    it('lets each level do only what belongs to it', async () => {
      const { sales, offers, sale, offer } = await fill();
      const [folder, inner, file, other] = [await idOf(sales), await idOf(offers), await idOf(sale), await idOf(offer)];
      const attempts: [string, () => Promise<unknown>][] = [
        ['add', () => drive.createFolder(tenant_id, sara, folder, 'n')],
        ['upload', () => drive.upload(tenant_id, sara, folder, [upload('u')])],
        ['rename', () => drive.change(tenant_id, sara, file, { name: 'renamed' })],
        ['replace', async () => drive.replace(tenant_id, sara, file, upload('r'), (await drive.list(tenant_id, sara, folder)).items.find(({ id }) => id === file)!.modified_at!.toISOString())],
        ['move', () => drive.change(tenant_id, sara, file, { parent_id: inner })],
        ['delete', () => drive.remove(tenant_id, sara, other)],
        ['own folder', () => drive.remove(tenant_id, sara, folder)],
        ['own name', () => drive.change(tenant_id, sara, folder, { name: 'mine' })],
      ];
      const done = async () => {
        const list: string[] = [];
        for (const [name, work] of attempts)
          await as(work).then(() => list.push(name), (error) => expect(error.message).toContain('صلاحية'));
        return list;
      };
      await allow(sales, [{ user_id: sara.id, level: 'view' }]);
      expect(await done()).toEqual([]);
      await allow(sales, [{ user_id: sara.id, level: 'edit' }, { role: UserRole.SALES_REP, level: 'view' }]);
      expect(await done()).toEqual(['add', 'upload', 'rename', 'replace']);
      await allow(sales, [{ user_id: sara.id, level: 'manage' }]);
      expect(await done()).toEqual(['add', 'upload', 'rename', 'replace', 'move', 'delete']);
    });

    it('does not let anyone delete or fill what they cannot see', async () => {
      const { sales, offers, salaries, sale } = await fill();
      const hidden = google.folder('hidden', { parents: [offers.id] });
      await sync.sync();
      await allow(sales, [{ user_id: sara.id, level: 'manage' }]);
      await allow(hidden, []);
      await allow(salaries, []);
      const [inner, target, file] = [await idOf(offers), await idOf(salaries), await idOf(sale)];
      await expect(as(() => drive.remove(tenant_id, sara, inner))).rejects.toThrow('ما لا تملك');
      await expect(as(() => drive.change(tenant_id, sara, file, { parent_id: target }))).rejects.toThrow('غير موجود');
      expect(google.files.get(offers.id)).toMatchObject({ trashed: false });
    });

    it('tells where the access comes from, and refuses employees of another company', async () => {
      const { sales, offers } = await fill();
      expect(await as(async () => drive.accessOf(tenant_id, admin, await idOf(offers)))).toEqual({ is_inherited: true, from: null, grants: [] });
      const grants: DriveGrant[] = [{ user_id: sara.id, level: 'view' }];
      expect(await allow(sales, grants)).toMatchObject({ is_inherited: false, grants });
      expect(await as(async () => drive.accessOf(tenant_id, admin, await idOf(offers)))).toMatchObject({ is_inherited: true, from: { name: 'sales' }, grants });
      const stranger = await db.user((await db.tenant()).id);
      await expect(allow(sales, [{ user_id: stranger.id, level: 'view' }])).rejects.toThrow('غير موجود');
      await expect(allow(sales, [...grants, ...grants])).rejects.toThrow('تكرر');
    });
  });
});
