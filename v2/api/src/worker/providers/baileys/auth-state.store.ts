import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BufferJSON, initAuthCreds, proto, type AuthenticationState, type SignalDataSet, type SignalDataTypeMap } from '@whiskeysockets/baileys';
import { Types } from 'mongoose';
import { SecretBox } from '../../../common/utils/secret-box.util';
import { InjectRepository, Repository } from '../../../database';
import { WhatsappAuthKey } from '../../../modules/whatsapp/entities/whatsapp-engine.entities';
import { LeaseService } from '../../lease.service';
import { type ProviderAccount, UnreadableSessionError } from '../whatsapp-provider';

const CREDENTIALS = 'creds';

/** The database compares text without regard to letter case, but some of these IDs differ only by it. */
const keyOf = (type: string, id: string) => `${type}:${Buffer.from(id).toString('hex')}`;

/** Keeps the keys of linked sessions, encrypted, in the database. */
@Injectable()
export class AuthStateStore {
  private readonly box: SecretBox;

  constructor(
    @InjectRepository(WhatsappAuthKey)
    private readonly keys: Repository<WhatsappAuthKey>,
    private readonly leases: LeaseService,
    config: ConfigService,
  ) {
    this.box = new SecretBox(config.get<string>('WHATSAPP_ENCRYPTION_KEY'));
  }

  async load(account: ProviderAccount, fencingToken: number): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
    // Written in bulk, which the repository does not offer, so each condition names the company and the number.
    const { collection } = this.keys.model;
    const own = { tenant_id: new Types.ObjectId(account.tenantId), whatsapp_account_id: new Types.ObjectId(account.id) };
    const read = async <T>(key: string): Promise<T | null> => {
      const record = await collection.findOne({ ...own, key });
      return record ? this.decrypt<T>(record.value as string) : null;
    };
    const write = async (entries: [key: string, value: unknown][]): Promise<void> => {
      if (!entries.length) return;
      await this.leases.assertOwned({ accountId: account.id, fencingToken });
      await collection.bulkWrite(entries.map(([key, value]) => {
        const filter = { ...own, key };
        return value == null
          ? { deleteOne: { filter } }
          : { updateOne: { filter, update: { $set: { value: this.encrypt(value) } }, upsert: true } };
      }));
    };

    let creds: AuthenticationState['creds'];
    try {
      creds = (await read<AuthenticationState['creds']>(CREDENTIALS)) ?? initAuthCreds();
    } catch {
      // Starting afresh here would silently unlink the phone.
      throw new UnreadableSessionError('The saved session cannot be decrypted with WHATSAPP_ENCRYPTION_KEY');
    }
    const state: AuthenticationState = {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const result: { [id: string]: SignalDataTypeMap[T] } = {};
          await Promise.all(ids.map(async (id) => {
            const value = await read<SignalDataTypeMap[T]>(keyOf(type, id)).catch(() => null);
            if (value === null) return;
            // Protobuf turns the bytes of this key into text when it is saved, and only the bytes work.
            result[id] = type === 'app-state-sync-key'
              ? (proto.Message.AppStateSyncKeyData.fromObject(value as object) as unknown as SignalDataTypeMap[T])
              : value;
          }));
          return result;
        },
        set: (data: SignalDataSet) =>
          write(Object.entries(data).flatMap(([type, values]) =>
            Object.entries(values ?? {}).map(([id, value]): [string, unknown] => [keyOf(type, id), value]))),
        listIds: async function* (type: keyof SignalDataTypeMap) {
          const range = { $gte: `${type}:`, $lt: `${type};` };
          for await (const record of collection.find({ ...own, key: range }, { projection: { key: 1 } }))
            yield Buffer.from(String(record.key).slice(type.length + 1), 'hex').toString();
        },
        clear: () => this.forget(account, fencingToken),
      },
    };
    return { state, saveCreds: () => write([[CREDENTIALS, state.creds]]) };
  }

  async forget(account: ProviderAccount, fencingToken: number): Promise<void> {
    await this.leases.assertOwned({ accountId: account.id, fencingToken });
    await this.keys.model.collection.deleteMany({
      tenant_id: new Types.ObjectId(account.tenantId),
      whatsapp_account_id: new Types.ObjectId(account.id),
    });
  }

  private encrypt(value: unknown): string {
    return this.box.encrypt(JSON.stringify(value, BufferJSON.replacer));
  }

  private decrypt<T>(value: string): T {
    return JSON.parse(this.box.decrypt(value), BufferJSON.reviver) as T;
  }
}
