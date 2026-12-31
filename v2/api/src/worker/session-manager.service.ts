import { Inject, Injectable, Logger } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { In, InjectRepository, Repository, runAsSystem, runAsTenant } from '../database';
import { Conversation } from '../modules/inbox/entities/conversation.entity';
import {
  WhatsappAccount, WhatsAppAccountStatus, WhatsAppConnection, WhatsAppLinkError,
} from '../modules/whatsapp/entities/whatsapp-account.entity';
import { EngineEvents } from './events.service';
import { InboundService } from './inbound.service';
import { LabelsService } from './labels.service';
import { Lease, LeaseLostError, LeaseService } from './lease.service';
import { OutboundService } from './outbound.service';
import {
  type CloseReason, type ProviderAccount, type ProviderEvent, type ProviderSession, type ReceivedMessage,
  UnreadableSessionError, WHATSAPP_PROVIDER, type WhatsAppProvider,
} from './providers/whatsapp-provider';

interface Running {
  account: ProviderAccount;
  lease: Lease;
  session: ProviderSession | null;
  /** WhatsApp has accepted the connection. */
  connected: boolean;
  /** Set once the session is being closed; its last events are still accepted until then. */
  closing: Promise<void> | null;
  accepting: boolean;
  /** When to read the labels that the phone already had; null once they are here. */
  labelsDue: number | null;
}

const { UNLINKED, LINKING, CONNECTED, RECONNECTING, UNLINKING } = WhatsAppConnection;
/** States in which a session should run. */
const wanted = [LINKING, CONNECTED, RECONNECTING];
const REPLACED_WAIT_MS = 5 * 60_000;
const LABELS_RETRY_MS = 15 * 60_000;

/** Runs one session for each linked number, and brings the numbers into the state that the API asks for. */
@Injectable()
export class SessionManager {
  private readonly logger = new Logger(SessionManager.name);
  private readonly running = new Map<string, Running>();
  private readonly retryAt = new Map<string, number>();
  private readonly failures = new Map<string, number>();
  private busy = false;
  private readingLabels = false;
  private stopped = false;
  /** Waits between tries of storing a message, for example while the database restarts. */
  storeRetriesMs = [500, 2_000, 5_000, 15_000, 30_000];

  /** A new connection is busy with other things first. */
  labelsWaitMs = 20_000;

  constructor(
    @InjectRepository(WhatsappAccount)
    private readonly accounts: Repository<WhatsappAccount>,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    private readonly leases: LeaseService,
    private readonly inbound: InboundService,
    private readonly outbound: OutboundService,
    private readonly labels: LabelsService,
    private readonly events: EngineEvents,
    @Inject(WHATSAPP_PROVIDER)
    private readonly provider: WhatsAppProvider,
  ) {}

  /** Starts and stops sessions. Safe to call often. */
  async tick(): Promise<void> {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      const accounts = await runAsSystem(() => this.accounts.find({ where: { connection: In([...wanted, UNLINKING]) } }));
      const active = new Map(accounts
        .filter(({ status, connection }) => status === WhatsAppAccountStatus.ACTIVE || connection === UNLINKING)
        .map((account) => [account.id, account]));
      // Chosen now, because what is known about the others is out of date once they are closed below.
      const idle = [...active.values()].filter(({ id }) => !this.running.has(id) && (this.retryAt.get(id) ?? 0) <= Date.now());
      await Promise.allSettled([...this.running.values()].map(async (entry) => {
        const account = active.get(entry.account.id);
        if (!account) await this.close(entry);
        else if (account.connection === UNLINKING) await this.unlink(entry, null);
      }));
      await Promise.allSettled(idle.map((account) => this.open(account)));
    } finally {
      this.busy = false;
    }
  }

  /** Runs on its own timer, because opening and closing many sessions can take longer than a lease lasts. */
  async renewLeases(): Promise<void> {
    await Promise.allSettled([...this.running.values()].map(async (entry) => {
      if (await this.leases.renew(entry.lease)) return;
      this.logger.warn(`Number ${entry.account.id} was taken by another engine`);
      entry.accepting = false;
      await this.close(entry);
    }));
  }

  /** Sends waiting messages and fetches waiting files. Numbers do not wait for each other. */
  async work(): Promise<void> {
    await Promise.allSettled([...this.running.values()].map(async (entry) => {
      const { account, session, lease } = entry;
      if (!session || !entry.connected) return;
      const isActive = async () => {
        if (!entry.connected || entry.closing) return false;
        await this.leases.assertOwned(lease);
        return true;
      };
      await Promise.allSettled([
        this.outbound.sendPending(account, session, isActive),
        this.inbound.downloadPending(account, session),
      ]);
    }));
  }

  /** Reads the labels that phones had before they were linked, one phone after the other. */
  async readLabels(): Promise<void> {
    if (this.readingLabels) return;
    this.readingLabels = true;
    try {
      const isDue = ({ connected, labelsDue }: Running) => connected && labelsDue !== null && labelsDue <= Date.now();
      for (const entry of [...this.running.values()].filter(isDue)) {
        if (!entry.connected) continue;
        entry.labelsDue = Date.now() + LABELS_RETRY_MS;
        try {
          await entry.session!.readLabels();
          await this.leases.assertOwned(entry.lease);
          await this.set(entry.account, { labels_imported_at: new Date() }, [CONNECTED]);
          entry.labelsDue = null;
        } catch (error: any) {
          this.logger.warn(`Number ${entry.account.id}: the labels were not read: ${error?.message}`);
        }
      }
    } finally {
      this.readingLabels = false;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.running.values()].map((entry) => this.close(entry)));
  }

  private async open(record: WhatsappAccount): Promise<void> {
    const account = { id: record.id, tenantId: record.tenant_id };
    const lease = await this.leases.acquire(account);
    if (!lease) return;
    if (record.connection === UNLINKING) {
      // The phone keeps showing the device until it notices that nobody uses it.
      await this.forget(account, lease);
      await this.setUnlinked(account, null, [UNLINKING]);
      await this.leases.release(lease);
      return;
    }

    const entry: Running = { account, lease, session: null, connected: false, closing: null, accepting: true, labelsDue: null };
    this.running.set(account.id, entry);
    try {
      if (record.connection === CONNECTED) await this.set(account, { connection: RECONNECTING }, [CONNECTED]);
      entry.session = await this.provider.open(account, lease.fencingToken, {
        emit: (event) => this.handle(entry, event),
        sentPayload: (messageId) => this.outbound.payloadOf(account, messageId),
      });
    } catch (error: any) {
      this.logger.error(`Number ${account.id} could not be opened: ${error?.message}`);
      this.waitAfterFailure(account.id);
      if (error instanceof UnreadableSessionError) await this.set(account, { connection_error: 'session_unreadable' });
      await this.close(entry);
    }
  }

  private async handle(entry: Running, event: ProviderEvent): Promise<void> {
    if (!entry.accepting) return;
    const { account } = entry;
    if (event.type === 'message') return this.store(entry, event.message);
    await this.leases.assertOwned(entry.lease);
    switch (event.type) {
      case 'status':
        return this.inbound.updateStatus(account, event.messageId, event.status);
      case 'qr':
        return this.set(account, { qr: event.qr, connection_error: null }, [LINKING]);
      case 'connected':
        return this.connected(entry, event.phoneNumber);
      case 'label':
        return this.labels.save(account, event.label);
      case 'label_chat':
        return this.labels.setChat(account, event.labelId, event.addresses, event.labeled);
      case 'same_person':
        return this.labels.join(account, event.addresses);
      case 'closed':
        entry.connected = false;
        // Closing waits for this very event to end.
        void this.afterClose(entry, event.reason).catch((error) => this.logger.error(`Closing failed: ${error?.message}`));
    }
  }

  /** WhatsApp counts the message as delivered by now, so it is not given up easily. */
  private async store({ account, lease }: Running, message: ReceivedMessage): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.leases.assertOwned(lease);
        return await this.inbound.receive(account, message);
      } catch (error: any) {
        if (error instanceof LeaseLostError) throw error;
        const wait = this.storeRetriesMs[attempt];
        this.logger.error(`Message ${message.id} was not stored${wait === undefined ? ', given up' : ''}: ${error?.message}`);
        if (wait === undefined) return;
        await delay(wait);
      }
    }
  }

  private async connected(entry: Running, phone_number: string): Promise<void> {
    const { account } = entry;
    const refusal = await this.refusalOf(account, phone_number);
    if (refusal) {
      this.logger.warn(`Number ${account.id}: the linked phone was refused (${refusal})`);
      void this.unlink(entry, refusal).catch((error) => this.logger.error(`Unlinking failed: ${error?.message}`));
      return;
    }
    this.failures.delete(account.id);
    this.retryAt.delete(account.id);
    entry.connected = true;
    const { labels_imported_at } = (await runAsTenant(account.tenantId, () => this.accounts.findOne({ where: { id: account.id } })))!;
    entry.labelsDue = labels_imported_at ? null : Date.now() + this.labelsWaitMs;
    await this.set(account, { connection: CONNECTED, connection_error: null, qr: null, phone_number, connected_at: new Date() }, wanted);
    this.logger.log(`Number ${account.id} connected`);
  }

  /** Customers must keep hearing from the number they know, and each number belongs to one record. */
  private refusalOf({ id, tenantId }: ProviderAccount, phone_number: string): Promise<WhatsAppLinkError | null> {
    return runAsTenant(tenantId, async () => {
      const known = await this.accounts.find({ where: { tenant_id: tenantId, or: [{ id }, { phone_number }] } });
      if (known.some((other) => other.id !== id)) return 'number_in_use';
      const own = known.find((account) => account.id === id);
      if (!own?.phone_number || own.phone_number === phone_number) return null;
      return (await this.conversations.count({ where: { tenant_id: tenantId, whatsapp_account_id: id } })) ? 'other_number' : null;
    });
  }

  private async afterClose(entry: Running, reason: CloseReason): Promise<void> {
    // The connection ended because this engine closed it.
    if (entry.closing) return;
    const { account } = entry;
    if (reason === 'logged_out' || reason === 'banned' || reason === 'qr_expired') {
      await this.close(entry, async () => {
        await this.forget(account, entry.lease);
        await this.setUnlinked(account, reason, wanted);
        // Someone asked for this at the same time.
        await this.setUnlinked(account, null, [UNLINKING]);
      });
      return;
    }
    await this.close(entry, async () => {
      await this.set(account, { qr: null, ...(reason === 'replaced' ? { connection_error: reason } : {}) }, wanted);
      await this.set(account, { connection: RECONNECTING }, [CONNECTED]);
    });
    if (reason === 'replaced') this.retryAt.set(account.id, Date.now() + REPLACED_WAIT_MS);
    else if (reason === 'lost') this.waitAfterFailure(account.id);
    await this.tick();
  }

  /** Removes the device from the phone and forgets its keys. */
  private async unlink(entry: Running, error: WhatsAppLinkError | null): Promise<void> {
    const { account, lease } = entry;
    entry.accepting = false;
    await entry.session?.logout().catch((failure) => this.logger.warn(`Number ${account.id} was not logged out: ${failure?.message}`));
    await this.close(entry, async () => {
      await this.forget(account, lease);
      await this.setUnlinked(account, error);
    });
  }

  private async forget(account: ProviderAccount, { fencingToken }: Lease): Promise<void> {
    await this.provider.forget(account, fencingToken);
    await this.labels.clear(account);
  }

  private setUnlinked(account: ProviderAccount, connection_error: WhatsAppLinkError | null, from?: WhatsAppConnection[]): Promise<void> {
    return this.set(account, { connection: UNLINKED, connection_error, qr: null, labels_imported_at: null }, from);
  }

  /** `finish` runs after the last event and while the number still belongs to this engine. */
  private close(entry: Running, finish?: () => Promise<void>): Promise<void> {
    entry.connected = false;
    entry.closing ??= (async () => {
      try {
        await entry.session?.close();
      } finally {
        entry.accepting = false;
        try {
          await finish?.();
        } finally {
          await this.leases.release(entry.lease);
          this.running.delete(entry.account.id);
        }
      }
    })();
    return entry.closing;
  }

  private waitAfterFailure(id: string): void {
    const failures = (this.failures.get(id) ?? 0) + 1;
    this.failures.set(id, failures);
    this.retryAt.set(id, Date.now() + Math.min(60_000, 1000 * 2 ** failures) + Math.random() * 1000);
  }

  /** Changes the number, if it is in one of the `from` states, and tells open pages. */
  private async set({ id, tenantId }: ProviderAccount, changes: Partial<WhatsappAccount>, from?: WhatsAppConnection[]): Promise<void> {
    const where = { id, tenant_id: tenantId, ...(from ? { connection: In(from) } : {}) };
    const { affected } = await runAsTenant(tenantId, () => this.accounts.update(where, changes));
    if (affected) await this.events.publish(tenantId, 'account', id);
  }
}
