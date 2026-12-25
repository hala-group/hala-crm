import { type Connection, Types } from 'mongoose';
import { type ProviderAccount, type SessionStatusEvent } from '@hala/shared';
import { type SessionAccount, type SessionRepository } from './session.manager.js';

interface AccountDocument {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  provider: 'baileys' | 'cloud_api';
  desiredState: 'connected' | 'disconnected';
  isDisabled?: boolean;
}

export class MongoSessionRepository implements SessionRepository {
  constructor(private readonly connection: Connection) {}
  private asAccount(record: AccountDocument): SessionAccount {
    return { id: record._id.toString(), tenantId: record.tenantId.toString(),
      desiredState: record.isDisabled ? 'disconnected' : record.desiredState, provider: record.provider };
  }
  async desiredAccounts(): Promise<SessionAccount[]> {
    const records = await this.connection.collection<AccountDocument>('whatsapp_accounts')
      .find({ desiredState: 'connected', isDisabled: { $ne: true }, provider: { $in: ['baileys', 'cloud_api'] } })
      .project<AccountDocument>({ _id: 1, tenantId: 1, desiredState: 1, provider: 1, isDisabled: 1 }).toArray();
    return records.map(record => this.asAccount(record));
  }
  async get(id: string): Promise<SessionAccount | null> {
    const record = await this.connection.collection<AccountDocument>('whatsapp_accounts').findOne({ _id: new Types.ObjectId(id) });
    return record ? this.asAccount(record) : null;
  }
  async update(event: SessionStatusEvent, workerId: string): Promise<void> {
    const accountId = new Types.ObjectId(event.accountId);
    const tenantId = new Types.ObjectId(event.tenantId);
    if (event.type === 'wa.qr') {
      await this.connection.collection('whatsapp_accounts').updateOne({ _id: accountId, tenantId, desiredState: 'connected' },
        { $set: { status: 'qr_pending', assignedWorkerId: workerId, leaseUpdatedAt: new Date() } });
      return;
    }
    const fields: Record<string, unknown> = {
      status: event.status, assignedWorkerId: workerId, leaseUpdatedAt: new Date(), lastError: event.error
    };
    if (event.status === 'connected') fields['lastConnectedAt'] = new Date();
    if (event.status === 'connected' && event.ownJid) fields['ownJid'] = event.ownJid;
    if (event.status === 'connected' && event.ownLid) fields['ownLid'] = event.ownLid;
    if (event.status === 'logged_out') fields['desiredState'] = 'disconnected';
    if (event.phoneNumber?.endsWith('@s.whatsapp.net')) fields['phoneNumber'] = event.phoneNumber.split('@')[0]?.split(':')[0];
    else if (event.phoneNumber && /^\+?[\d\s()-]{6,25}$/.test(event.phoneNumber)) fields['phoneNumber'] = event.phoneNumber;
    const clearOldLid = event.status === 'connected' && Boolean(event.ownJid) && !event.ownLid;
    const scope = { _id: accountId, tenantId, ...(event.status === 'connected' ? { desiredState: 'connected', isDisabled: { $ne: true } } : {}) };
    await this.connection.collection('whatsapp_accounts').updateOne(scope, {
      $set: fields, ...(clearOldLid ? { $unset: { ownLid: '' } } : {})
    });
  }
  async clearAuth(account: ProviderAccount): Promise<void> {
    const scope = { tenantId: new Types.ObjectId(account.tenantId), accountId: new Types.ObjectId(account.id) };
    await this.connection.collection('wa_auth_states').deleteMany(scope);
    // Labels mirror the linked phone, and linking again sends them afresh, possibly from another phone.
    await Promise.all([this.connection.collection('wa_labels').deleteMany(scope),
      this.connection.collection('wa_label_chats').deleteMany(scope)]);
    await this.connection.collection('whatsapp_accounts').updateOne({ _id: scope.accountId, tenantId: scope.tenantId },
      { $unset: { labelsImportedAt: '' } });
  }
}
