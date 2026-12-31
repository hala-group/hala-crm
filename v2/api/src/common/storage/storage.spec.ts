import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import multer from 'multer';
import { createStore } from './index';
import { HostingerStore, storageKey } from './hostinger-store';
import type { FileStore } from './file-store';

const secret = 's'.repeat(40);

/** Answers like the PHP endpoints in v2/deploy/hostinger. */
function startEndpoints(files: Map<string, Buffer>): Promise<Server> {
  const app = express();
  app.use((req, res, next) => {
    if (req.headers.authorization === `Bearer ${secret}`) next();
    else res.status(401).json({ error: 'unauthorized' });
  });
  app.post('/upload.php', multer().single('file'), (req, res) => {
    files.set(req.body.key, req.file!.buffer);
    res.status(201).json({ key: req.body.key });
  });
  app.all('/files.php', (req, res) => {
    const key = String(req.query.key);
    const found = files.get(key);
    if (!found) res.status(404).json({ error: 'file_not_found' });
    else if (req.method === 'DELETE') res.json({ deleted: files.delete(key) });
    else res.type('application/octet-stream').send(found);
  });
  const server = createServer(app);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

describe('file storage', () => {
  const files = new Map<string, Buffer>();
  let server: Server;
  let url: string;
  const stores: Record<string, FileStore> = {};

  beforeAll(async () => {
    process.env.UPLOAD_DIR = path.join(tmpdir(), 'hala-crm-tests');
    server = await startEndpoints(files);
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    stores.local = createStore({});
    stores.hostinger = createStore({
      STORAGE_DRIVER: 'hostinger', HOSTINGER_STORAGE_API_URL: `${url}/`, HOSTINGER_STORAGE_API_KEY: secret,
    });
  });
  afterAll(() => server?.close());

  it.each(['local', 'hostinger'])('writes, replaces, reads and removes a file (%s)', async (driver) => {
    const store = stores[driver];
    const name = `files/a/${randomUUID()}.csv`;
    expect(await store.read(name)).toBeNull();
    expect(await store.open(name)).toBeNull();
    await store.write(name, Buffer.from('one'));
    await store.write(name, Buffer.from('اثنان'));
    expect((await store.read(name))!.toString()).toBe('اثنان');
    const opened = (await store.open(name))!;
    if ('stream' in opened) {
      const parts: Buffer[] = [];
      for await (const part of opened.stream) parts.push(Buffer.from(part));
      expect(Buffer.concat(parts).toString()).toBe('اثنان');
    } else expect(opened.path).toContain(path.basename(name));
    await store.remove(name);
    await store.remove(name);
    expect(await store.read(name)).toBeNull();
  });

  it.each(['local', 'hostinger'])('refuses names that lead elsewhere (%s)', async (driver) => {
    for (const name of ['../x', 'media/../../x', '/etc/passwd', 'C:/x', 'media\\..\\..\\x', ''])
      await expect(stores[driver].write(name, Buffer.from('x'))).rejects.toThrow('Invalid file name');
  });

  it('keeps the files of v2 under one key of its own', () => {
    const [first, second] = [storageKey('media/a.png'), storageKey('media/b.png')];
    expect(first).toMatch(/^[a-f0-9]{24}\/[a-f0-9]{24}\/[a-f0-9]{24}\/original$/);
    expect(first).not.toBe(second);
    expect(first.split('/')[0]).toBe(second.split('/')[0]);
  });

  it('does not take a fault of the storage for a missing file', async () => {
    const wrongKey = new HostingerStore(url, 'x'.repeat(40));
    await expect(wrongKey.read('media/a.png')).rejects.toThrow('401');
    await expect(wrongKey.write('media/a.png', Buffer.from('x'))).rejects.toThrow('401');
    await expect(new HostingerStore(`${url}/wrong`, secret).read('media/a.png')).rejects.toThrow('404');
  });

  it('goes on after a large file failed', async () => {
    const store = stores.hostinger;
    const large = Buffer.alloc(6 * 1024 * 1024, 'x');
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('away'));
    const [first, second] = await Promise.allSettled([store.write('files/1', large), store.write('files/2', large)]);
    expect([first.status, second.status]).toEqual(['rejected', 'fulfilled']);
    expect((await store.read('files/2'))!.equals(large)).toBe(true);
    vi.restoreAllMocks();
  });

  it('refuses incomplete or unsafe settings', () => {
    expect(() => createStore({ STORAGE_DRIVER: 's3' })).toThrow('STORAGE_DRIVER');
    expect(() => createStore({ STORAGE_DRIVER: 'hostinger' })).toThrow('HOSTINGER_STORAGE_API_URL');
    expect(() => new HostingerStore('http://files.example.test', secret)).toThrow('HTTPS');
    expect(() => new HostingerStore('https://files.example.test', 'short')).toThrow('32 characters');
  });
});
