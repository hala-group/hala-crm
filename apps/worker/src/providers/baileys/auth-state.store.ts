import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { type Connection, Types } from 'mongoose';
import { BufferJSON, initAuthCreds, proto, type AuthenticationState, type SignalDataTypeMap, type SignalDataSet } from '@whiskeysockets/baileys';
import { type ProviderAccount } from '@hala/shared';
import { LeaseService } from '../../session/lease.service.js';

interface StoredAuth { tenantId: Types.ObjectId; accountId: Types.ObjectId; key: string; valueEnc: string; fencingToken: number }

/** Baileys 6 stored LID sessions and sender keys without the "_1" LID marker that Baileys 7 looks up. */
export function baileys6KeyId(type: string, id: string): string | undefined {
  const legacy = type === 'session' ? id.replace(/^(\d+)_1\.(\d+)$/, '$1.$2')
    : type === 'sender-key' ? id.replace(/::(\d+)_1::(\d+)$/, '::$1::$2') : id;
  return legacy === id ? undefined : legacy;
}

export class EncryptedAuthStateStore {
  private readonly key: Buffer;
  constructor(private readonly connection: Connection, private readonly leases: LeaseService, keyBase64: string) {
    this.key = Buffer.from(keyBase64, 'base64');
    if (this.key.length !== 32) throw new Error('ENCRYPTION_KEY_BASE64 must decode to 32 bytes');
  }

  private encrypt(value: unknown): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const plain = Buffer.from(JSON.stringify(value, BufferJSON.replacer));
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${ciphertext.toString('base64')}`;
  }

  private decrypt<T>(value: string): T {
    const [iv, tag, ciphertext] = value.split('.');
    if (!iv || !tag || !ciphertext) throw new Error('Invalid auth state');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString(), BufferJSON.reviver) as T;
  }

  async load(account: ProviderAccount, fencingToken: number): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
    const tenantId = new Types.ObjectId(account.tenantId);
    const accountId = new Types.ObjectId(account.id);
    const collection = this.connection.collection<StoredAuth>('wa_auth_states');
    const read = async <T>(key: string): Promise<T | null> => {
      const record = await collection.findOne({ tenantId, accountId, key });
      if (!record) return null;
      try {
        return this.decrypt<T>(record.valueEnc);
      } catch {
        return null;
      }
    };
    const assertOwned = () => this.leases.assertOwned({ accountId: account.id, workerId: this.leases.workerId, fencingToken });
    const writeOperation = (key: string, value: unknown) => value === null || value === undefined
      ? { deleteOne: { filter: { tenantId, accountId, key } } }
      : { updateOne: {
        filter: { tenantId, accountId, key },
        update: { $set: { valueEnc: this.encrypt(value), fencingToken, updatedAt: new Date() },
          $setOnInsert: { tenantId, accountId, key, createdAt: new Date() } },
        upsert: true
      } };
    const creds = (await read<AuthenticationState['creds']>('creds')) ?? initAuthCreds();
    const state: AuthenticationState = {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const result: { [id: string]: SignalDataTypeMap[T] } = {};
          await Promise.all(ids.map(async id => {
            const legacyId = baileys6KeyId(type, id);
            const value = await read<SignalDataTypeMap[T]>(`${type}:${id}`)
              ?? (legacyId ? await read<SignalDataTypeMap[T]>(`${type}:${legacyId}`) : null);
            if (!value) return;
            // Protobuf turns the key bytes into base64 text when saved, and app state can only be read with the bytes.
            result[id] = type === 'app-state-sync-key'
              ? proto.Message.AppStateSyncKeyData.fromObject(value as object) as unknown as SignalDataTypeMap[T] : value;
          }));
          return result;
        },
        set: async (data: SignalDataSet) => {
          const writes = Object.entries(data).flatMap(([type, values]) =>
            Object.entries(values ?? {}).flatMap(([id, value]) => {
              const legacyId = baileys6KeyId(type, id);
              // Drop the old copy so that a deleted session cannot come back through the fallback above.
              return [writeOperation(`${type}:${id}`, value), ...(legacyId ? [writeOperation(`${type}:${legacyId}`, null)] : [])];
            }));
          if (!writes.length) return;
          await assertOwned();
          await collection.bulkWrite(writes);
        },
        listIds: async function* (type: keyof SignalDataTypeMap) {
          const range = { $gte: `${type}:`, $lt: `${type};` };
          for await (const record of collection.find({ tenantId, accountId, key: range }, { projection: { key: 1 } })) {
            yield record.key.slice(type.length + 1);
          }
        },
        clear: async () => {
          await assertOwned();
          await collection.deleteMany({ tenantId, accountId });
        }
      }
    };
    return { state, saveCreds: async () => {
      await assertOwned();
      await collection.bulkWrite([writeOperation('creds', state.creds)]);
    } };
  }
}
