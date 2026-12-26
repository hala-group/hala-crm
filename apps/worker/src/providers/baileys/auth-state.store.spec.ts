import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { connect, connection, disconnect, Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { type Lease, type LeaseBackend, LeaseService } from '../../session/lease.service.js';
import { proto } from '@whiskeysockets/baileys';
import { EncryptedAuthStateStore } from './auth-state.store.js';

class MemoryLeases implements LeaseBackend {
  currentLease: Lease | null = null;
  counter = 0;
  async acquire(accountId: string, workerId: string): Promise<Lease | null> {
    if (this.currentLease) return null;
    this.currentLease = { accountId, workerId, fencingToken: ++this.counter };
    return this.currentLease;
  }
  async renew(lease: Lease): Promise<boolean> { return this.currentLease?.fencingToken === lease.fencingToken; }
  async release(lease: Lease): Promise<boolean> {
    if (!(await this.renew(lease))) return false;
    this.currentLease = null;
    return true;
  }
  async current(): Promise<Lease | null> { return this.currentLease; }
}

describe('encrypted Baileys auth state', () => {
  let mongo: MongoMemoryServer;
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    await connect(mongo.getUri());
  }, 180_000);
  afterAll(async () => { await disconnect(); await mongo?.stop(); });

  it('reads keys saved by Baileys 6 under their old names and moves them on the next write', async () => {
    const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
    const leases = new LeaseService(new MemoryLeases(), 'worker', 30_000);
    const lease = await leases.acquire(account.id);
    const { state: { keys } } = await new EncryptedAuthStateStore(connection, leases, randomBytes(32).toString('base64')).load(account, lease!.fencingToken);
    const stored = async () => (await connection.collection('wa_auth_states').find({ accountId: new Types.ObjectId(account.id) }).toArray())
      .map(record => record['key'] as string).sort();
    const bytes = (value: string) => Buffer.from(value);
    await keys.set({ session: { '777.52': bytes('lid session'), '201.0': bytes('phone session') },
      'sender-key': { '1@g.us::777::52': bytes('group key') } });
    expect(await keys.get('session', ['777_1.52'])).toEqual({ '777_1.52': bytes('lid session') });
    expect(await keys.get('sender-key', ['1@g.us::777_1::52'])).toEqual({ '1@g.us::777_1::52': bytes('group key') });

    await keys.set({ session: { '777_1.52': bytes('updated') } });
    expect(await keys.get('session', ['777_1.52'])).toEqual({ '777_1.52': bytes('updated') });
    expect(await stored()).toEqual(['sender-key:1@g.us::777::52', 'session:201.0', 'session:777_1.52']);
    const ids: string[] = [];
    for await (const id of keys.listIds!('session')) ids.push(id);
    expect(ids.sort()).toEqual(['201.0', '777_1.52']);

    await keys.set({ session: { '777_1.52': null }, 'sender-key': { '1@g.us::777_1::52': null } });
    expect(await keys.get('session', ['777_1.52'])).toEqual({});
    expect(await stored()).toEqual(['session:201.0']);
  });

  it('returns app state keys as bytes after a restart', async () => {
    const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
    const leases = new LeaseService(new MemoryLeases(), 'worker', 30_000);
    const lease = await leases.acquire(account.id);
    const { state: { keys } } = await new EncryptedAuthStateStore(connection, leases, randomBytes(32).toString('base64')).load(account, lease!.fencingToken);
    const keyData = randomBytes(32);
    await keys.set({ 'app-state-sync-key': { AAAA: proto.Message.AppStateSyncKeyData.create({ keyData, timestamp: 1 }) } });
    const saved = (await keys.get('app-state-sync-key', ['AAAA']))['AAAA']!;
    expect(saved.keyData).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(saved.keyData!)).toEqual(keyData);
  });

  it('encrypts credentials and rejects stale fencing tokens after failover', async () => {
    const backend = new MemoryLeases();
    const key = randomBytes(32).toString('base64');
    const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
    const firstLease = new LeaseService(backend, 'worker-a', 30_000);
    const first = await firstLease.acquire(account.id);
    expect(first?.fencingToken).toBe(1);
    const firstStore = new EncryptedAuthStateStore(connection, firstLease, key);
    const firstState = await firstStore.load(account, first!.fencingToken);
    firstState.state.creds.advSecretKey = 'private-test-marker';
    await firstState.saveCreds();
    const raw = await connection.collection('wa_auth_states').findOne({ accountId: new Types.ObjectId(account.id), key: 'creds' });
    expect(raw?.['valueEnc']).toBeTypeOf('string');
    expect(raw?.['valueEnc']).not.toContain('private-test-marker');
    await firstLease.release(first!);

    const secondLease = new LeaseService(backend, 'worker-b', 30_000);
    const second = await secondLease.acquire(account.id);
    expect(second?.fencingToken).toBe(2);
    const secondStore = new EncryptedAuthStateStore(connection, secondLease, key);
    const secondState = await secondStore.load(account, second!.fencingToken);
    expect(secondState.state.creds.advSecretKey).toBe('private-test-marker');
    secondState.state.creds.advSecretKey = 'new-owner-secret';
    await secondState.saveCreds();
    await expect(firstState.saveCreds()).rejects.toThrow('STALE_SESSION_FENCE');
    expect((await connection.collection('wa_auth_states').findOne({ accountId: new Types.ObjectId(account.id), key: 'creds' }))?.['fencingToken']).toBe(2);
  });
});
