import { Injectable } from '@nestjs/common';
import { In, InjectRepository, Repository, runAsSystem, runAsTenant } from '../database';
import { WhatsappLabel, WhatsappLabelChat } from '../modules/whatsapp/entities/whatsapp-engine.entities';
import { EngineEvents } from './events.service';
import type { ProviderAccount, ProviderLabel } from './providers/whatsapp-provider';

/** Keeps a copy of the labels on the phones. */
@Injectable()
export class LabelsService {
  /** Numbers whose labels changed since the last report. */
  private readonly changed = new Map<string, ProviderAccount>();

  constructor(
    @InjectRepository(WhatsappLabel)
    private readonly labels: Repository<WhatsappLabel>,
    @InjectRepository(WhatsappLabelChat)
    private readonly chats: Repository<WhatsappLabelChat>,
    private readonly events: EngineEvents,
  ) {}

  async save(account: ProviderAccount, { id, name, color, position, hidden, deleted }: ProviderLabel): Promise<void> {
    const key = { ...this.own(account), label_id: id };
    // The company is part of the key, and adding a record accepts it only once.
    await runAsSystem(async () => {
      const set = { hidden, deleted, ...(name?.trim() ? { name: name.trim() } : {}), color, position };
      await this.labels.model.updateOne(key, { $set: set }, { upsert: true });
      if (deleted) await this.chats.delete(key);
    });
    this.changed.set(account.id, account);
  }

  async setChat(account: ProviderAccount, label_id: string, addresses: string[], labeled: boolean): Promise<void> {
    const own = { ...this.own(account), label_id };
    await runAsSystem(async () => {
      if (!labeled) await this.chats.delete({ ...own, address: In(addresses) });
      else for (const address of addresses) await this.chats.model.updateOne({ ...own, address }, {}, { upsert: true });
    });
    this.changed.set(account.id, account);
  }

  /** What was stored under one address of a person now counts for the others too. */
  async join(account: ProviderAccount, addresses: string[]): Promise<void> {
    const known = await runAsTenant(account.tenantId, () =>
      this.chats.find({ where: { ...this.own(account), address: In(addresses) } }));
    const labels = Map.groupBy(known, ({ label_id }) => label_id);
    for (const [label, chats] of labels)
      if (chats.length < addresses.length) await this.setChat(account, label, addresses, true);
  }

  /** Nothing keeps them current once the phone is unlinked. */
  async clear(account: ProviderAccount): Promise<void> {
    await runAsTenant(account.tenantId, async () => {
      await this.chats.delete(this.own(account));
      await this.labels.delete(this.own(account));
    });
    this.changed.set(account.id, account);
  }

  /** One report for many changes, because reading the labels of a phone brings thousands. */
  async publishChanges(): Promise<void> {
    const accounts = [...this.changed.values()];
    this.changed.clear();
    for (const { id, tenantId } of accounts) await this.events.publish(tenantId, 'labels', id);
  }

  private own({ id, tenantId }: ProviderAccount) {
    return { tenant_id: tenantId, whatsapp_account_id: id };
  }
}
