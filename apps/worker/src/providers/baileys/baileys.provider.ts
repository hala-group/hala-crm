import makeWASocket, { areJidsSameUser, Browsers, BufferJSON, decryptPollVote, DisconnectReason, extractMessageContent, getHistoryMsg, jidNormalizedUser,
  getKeyAuthor, LabelAssociationType, makeCacheableSignalKeyStore, proto, type AnyMessageContent, type WASocket, type WAMessage, type WAMessageKey } from '@whiskeysockets/baileys';
import { setTimeout as delay } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { type Connection, Types } from 'mongoose';
import { type ProviderAccount, type ProviderCapability, type ProviderEvent, type ProviderSession, type ProviderMessageKey, type ProviderSendRequest, type HistorySyncTarget, type NormalizedInboundMessage, BAILEYS_CAPABILITIES, type WhatsAppProvider } from '@hala/shared';
import { EncryptedAuthStateStore } from './auth-state.store.js';
import { normalizeBaileysMessage } from './normalize-message.js';
import { InitialHistorySync } from './initial-history-sync.js';
import { chatReadStateFromUpdate, contactFromChat } from './chat-contact.js';
import { downloadHistoryBatch, type HistoryBatch, pageHistory } from './history.js';
import { downloadBaileysMedia } from './media-downloader.js';
import { WhatsAppWebVersion } from './web-version.js';

const EVENT_RELEASE_INTERVAL_MS = 3_000;
const DRAIN_TIMEOUT_MS = 5_000;
const APP_STATE_SETTLE_MS = 30_000;
const APP_STATE_TIMEOUT_MS = 5 * 60_000;
const LABEL_RETRY_MS = 60 * 60_000;
const CONTACT_BATCH = 50;

interface UndecryptableMessage { chat: string; direction: 'in' | 'out'; reason: string }

const silentProtocolLogger: NonNullable<Parameters<typeof makeWASocket>[0]['logger']> = {
  level: 'silent',
  child: () => silentProtocolLogger,
  trace: () => {}, debug: () => {}, info: () => {}, warn: () => {}, error: () => {}
};

/**
 * Baileys reports unreadable messages and failed message handling only through its logger.
 * Other details are dropped because they can hold session material or message content.
 */
export function protocolLogger(
  onUndecryptable: (key: WAMessageKey, reason: string) => void,
  onError: (text: string, reason: string) => void
): typeof silentProtocolLogger {
  const logger: typeof silentProtocolLogger = {
    ...silentProtocolLogger,
    child: () => logger,
    error: (details: unknown, text?: string) => {
      const { key, err, error } = (details ?? {}) as { key?: WAMessageKey; err?: { message?: string }; error?: { message?: string } };
      const reason = (err?.message ?? error?.message ?? 'unknown reason').slice(0, 200);
      // A rolled back key transaction rethrows, so its cause is reported by the operation that failed.
      if (text?.startsWith('transactWith failed')) return;
      if (text !== 'failed to decrypt message') onError(text ?? 'protocol error', reason);
      else if (key?.id) onUndecryptable(key, reason);
    },
    // Baileys swallows failed contact and label syncs, so this warning is the only trace of the cause.
    warn: (details: unknown, text?: string) => {
      if (text !== 'app-state page failed') return;
      const { err, name } = (details ?? {}) as { err?: { message?: string }; name?: string };
      onError(`${text} (${name ?? 'unknown'})`, (err?.message ?? 'unknown reason').replace(/https?:\S+/g, '[url]').slice(0, 200));
    }
  };
  return logger;
}

function normalizeLid(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^([0-9]+)(?::[0-9]+)?(?:@lid)?$/.exec(value);
  return match ? `${match[1]}@lid` : undefined;
}

export class BaileysProvider implements WhatsAppProvider {
  readonly name = 'baileys';
  readonly capabilities: ReadonlySet<ProviderCapability> = new Set(BAILEYS_CAPABILITIES);
  private readonly sockets = new Map<string, WASocket>();
  private readonly contactPublishers = new WeakMap<WASocket,
    (contact: Extract<ProviderEvent, { type: 'wa.contact' }>['contact']) => Promise<void>>();
  private readonly contactSyncs = new WeakSet<WASocket>();
  private readonly historySessions = new WeakMap<WASocket, { signal: AbortSignal; replay(): Promise<void> }>();
  private readonly labelRetryAt = new Map<string, number>();
  private appStateSyncs = Promise.resolve();
  private readonly importingHistory = new WeakSet<WASocket>();
  private readonly initialHistory = new InitialHistorySync();
  private readonly undecryptable = new Map<string, Map<string, UndecryptableMessage>>();
  private readonly polls = new Map<string, { creatorJid: string; secret: Uint8Array; options: { id: string; text: string }[] }>();
  private readonly messageCache = new Map<string, { message: proto.IMessage; fromMe: boolean }>();
  private readonly logger = new Logger(BaileysProvider.name);
  private readonly webVersion = new WhatsAppWebVersion();
  constructor(
    private readonly auth: EncryptedAuthStateStore,
    private readonly connection?: Connection,
    private readonly shutdown?: AbortSignal,
    private readonly appStateSettleMs = APP_STATE_SETTLE_MS,
    private readonly appStateTimeoutMs = APP_STATE_TIMEOUT_MS
  ) {}

  /** Reads saved contacts and labels for one number at a time, because a full read is heavy for the worker. */
  private syncAppState(signal: AbortSignal, work: () => Promise<void>): Promise<void> {
    const run = this.appStateSyncs.then(() => this.untilAborted(signal, work));
    this.appStateSyncs = run.catch(() => {});
    return run;
  }

  private async untilAborted(signal: AbortSignal, work: () => Promise<void>): Promise<void> {
    signal.throwIfAborted();
    let stop = () => {};
    const stopped = new Promise<never>((_, reject) => {
      stop = () => reject(new Error('App state sync stopped'));
      signal.addEventListener('abort', stop, { once: true });
    });
    try { await Promise.race([work(), stopped]); }
    finally { signal.removeEventListener('abort', stop); }
  }

  private cacheKey(accountId: string, id: string): string {
    return `${accountId}:${id}`;
  }

  private cacheMessage(accountId: string, id: string, message: proto.IMessage, fromMe: boolean): void {
    const key = this.cacheKey(accountId, id);
    if (this.messageCache.size >= 2000) {
      const oldestKey = this.messageCache.keys().next().value;
      if (oldestKey) this.messageCache.delete(oldestKey);
    }
    this.messageCache.set(key, { message, fromMe });
  }

  private async saveRawMessageToDb(accountId: string, id: string, message: proto.IMessage, fromMe: boolean): Promise<void> {
    if (!this.connection?.db) return;
    try {
      await this.connection.db.collection('wa_raw_messages').updateOne(
        { accountId: new Types.ObjectId(accountId), id },
        {
          $set: { raw: JSON.stringify(message, BufferJSON.replacer), fromMe, updatedAt: new Date() },
          $setOnInsert: { accountId: new Types.ObjectId(accountId), id, createdAt: new Date() }
        },
        { upsert: true }
      );
    } catch (error) {
      this.logger.warn(`Failed to persist raw message ${id}: ${(error as Error).message}`);
    }
  }

  /** Baileys resends what this returns under our identity, so a stored message must match the requested direction. */
  async getMessage(accountId: string, id: string, fromMe: boolean): Promise<proto.IMessage | undefined> {
    const cached = this.messageCache.get(this.cacheKey(accountId, id));
    if (cached) return cached.fromMe === fromMe ? cached.message : undefined;

    if (this.connection?.db) {
      try {
        const doc = await this.connection.db.collection('wa_raw_messages').findOne({
          accountId: new Types.ObjectId(accountId),
          id
        });
        if (typeof doc?.['fromMe'] === 'boolean' && doc['fromMe'] !== fromMe) return undefined;
        const msg = await this.connection.db.collection('messages').findOne({
          accountId: new Types.ObjectId(accountId),
          waMessageId: id
        });
        if (msg && (msg['direction'] === 'out') !== fromMe) return undefined;
        // Raw copies saved before the direction was recorded need the inbox record to confirm it.
        if (doc?.['raw'] && (msg || typeof doc['fromMe'] === 'boolean')) {
          const parsed = JSON.parse(doc['raw'] as string, BufferJSON.reviver) as proto.IMessage;
          this.cacheMessage(accountId, id, parsed, fromMe);
          return parsed;
        }
        if (msg) {
          if (msg['text']) {
            const textMsg: proto.IMessage = { conversation: msg['text'] as string };
            this.cacheMessage(accountId, id, textMsg, fromMe);
            return textMsg;
          }
          if (msg['type'] === 'reaction' && msg['reaction']) {
            const reactionMsg: proto.IMessage = {
              reactionMessage: {
                key: {
                  remoteJid: msg['outbound']?.['to'] as string | undefined,
                  id: msg['reaction']?.['targetWaMessageId'] as string | undefined,
                  fromMe: (msg['reaction']?.['targetFromMe'] ?? false) as boolean
                },
                text: msg['reaction']?.['emoji'] as string | undefined,
                senderTimestampMs: msg['timestamp'] ? new Date(msg['timestamp'] as string).getTime() : undefined
              }
            };
            this.cacheMessage(accountId, id, reactionMsg, fromMe);
            return reactionMsg;
          }
        }
      } catch (error) {
        this.logger.warn(`Error retrieving message ${id}: ${(error as Error).message}`);
      }
    }

    return undefined;
  }

  async open(account: ProviderAccount, fencingToken: number, emit: (event: ProviderEvent) => Promise<void>): Promise<ProviderSession> {
    const { state, saveCreds } = await this.auth.load(account, fencingToken);
    const syncFullHistory = this.initialHistory.useFullHistory(account.id, Boolean(state.creds.me || state.creds.account));
    if (syncFullHistory) this.logger.log(`Requesting initial WhatsApp history for account ${account.id}`);
    const historySession = new AbortController();
    const signal = this.shutdown ? AbortSignal.any([historySession.signal, this.shutdown]) : historySession.signal;
    let historyDownloads = Promise.resolve();
    let historyWrites = Promise.resolve();
    let credentialsWrite = Promise.resolve();
    const importHistory = (history: HistoryBatch): Promise<void> => {
      historyWrites = historyWrites.then(async () => {
        if (signal.aborted) return;
        await this.processHistoryData(history, account, emit, signal, socket.user?.id, socket.user?.lid);
      }).catch(() => this.logger.error(`WhatsApp history persistence failed for account ${account.id}`));
      return historyWrites;
    };
    const queueHistory = (message: proto.Message.IHistorySyncNotification): Promise<void> => {
      if (!message.initialHistBootstrapInlinePayload?.length && !(message.mediaKey?.length && message.directPath)) return historyDownloads;
      const batch = `type ${message.syncType ?? 'unknown'}, chunk ${message.chunkOrder ?? 'unknown'}`;
      historyDownloads = historyDownloads.then(async () => {
        if (signal.aborted) return;
        this.logger.log(`Reading WhatsApp history for account ${account.id}, ${batch}`);
        const history = await downloadHistoryBatch(message, signal);
        this.logger.log(`Decoded WhatsApp history for account ${account.id}, ${batch}: ${history.chats.length} chats, ${history.messages.length} messages`);
        await importHistory(history);
      }).catch(error => {
        if (signal.aborted) return;
        const status = (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        const reason = typeof status === 'number' ? `HTTP ${status}`
          : error instanceof Error && ['AbortError', 'CanceledError', 'TimeoutError'].includes(error.name)
            ? 'download timed out' : 'download or decode failed';
        this.logger.warn(`WhatsApp history for account ${account.id}, ${batch}: ${reason}`);
      });
      return historyDownloads;
    };
    const version = await this.webVersion.resolve();
    const keys = makeCacheableSignalKeyStore(state.keys, silentProtocolLogger);
    const socket = makeWASocket({
      ...(version ? { version } : {}),
      logger: protocolLogger((key, reason) => this.noteUndecryptable(account, key, reason, socket.user),
        (text, reason) => this.logger.warn(`WhatsApp protocol error for account ${account.id}: ${text}: ${reason}`)),
      auth: {
        creds: state.creds,
        keys
      },
      browser: Browsers.ubuntu('Hala CRM'),
      syncFullHistory,
      getMessage: async (key: proto.IMessageKey) => {
        if (!key.id) return undefined;
        return this.getMessage(account.id, key.id, Boolean(key.fromMe));
      },
      shouldSyncHistoryMessage: message => {
        void queueHistory(message);
        return true;
      }
    });
    this.sockets.set(account.id, socket);
    this.contactPublishers.set(socket, contact => emit({ type: 'wa.contact', accountId: account.id,
      tenantId: account.tenantId, contact }));
    this.historySessions.set(socket, { signal, replay: async () => {
      const acceptedIds = (state.creds.processedHistoryMessages ?? []).flatMap(({ key }) => key.id ? [key.id] : []);
      await this.replayAcceptedHistory(account, acceptedIds, signal, queueHistory);
      await historyWrites;
    } });
    const deliveries = new Set<Promise<void>>();
    const track = (work: Promise<void>): void => {
      deliveries.add(work);
      void work.finally(() => deliveries.delete(work));
    };
    const notify = (event: ProviderEvent): void => {
      track(emit(event).catch(() => this.logger.warn('Session event rejected')));
    };
    // Labels change in order: adding a chat and then removing it must not be stored the other way round.
    let labelWrites = Promise.resolve();
    let labelsRejected = false;
    const notifyLabel = (event: ProviderEvent): void => {
      labelWrites = labelWrites.then(() => emit(event)).catch(() => {
        labelsRejected = true;
        this.logger.warn('Session event rejected');
      });
      track(labelWrites);
    };
    // Only the read has a time limit. Storing thousands of entries can take longer, and stopping it would repeat the read.
    const readAppState = (name: 'regular' | 'critical_unblock_low'): Promise<void> =>
      this.untilAborted(AbortSignal.any([signal, AbortSignal.timeout(this.appStateTimeoutMs)]), () => socket.resyncAppState([name], false));
    const importLabels = async (): Promise<void> => {
      const accounts = this.connection?.db?.collection('whatsapp_accounts');
      const scope = { _id: new Types.ObjectId(account.id), tenantId: new Types.ObjectId(account.tenantId) };
      if (!accounts || await accounts.findOne({ ...scope, labelsImportedAt: { $exists: true } }, { projection: { _id: 1 } })) return;
      labelsRejected = false;
      // WhatsApp repeats existing labels only to a device with no saved position for this state.
      await keys.set({ 'app-state-sync-version': { regular: null } });
      await readAppState('regular');
      await labelWrites;
      // Baileys resolves even when the sync fails, and saves a position only when it succeeds.
      const saved = await keys.get('app-state-sync-version', ['regular']);
      if (!saved['regular']?.version || labelsRejected || signal.aborted) throw new Error('Label import incomplete');
      await accounts.updateOne(scope, { $set: { labelsImportedAt: new Date() } });
    };
    // Starts once the connection has settled, so that a number which keeps dropping adds no load.
    const syncSavedState = async (): Promise<void> => {
      const wait = (ms: number) => delay(ms, undefined, { signal, ref: false });
      await wait(this.appStateSettleMs);
      await this.syncAppState(signal, async () => {
        await readAppState('critical_unblock_low');
        await contactWrites;
      }).catch(() => {
        if (!signal.aborted) this.logger.warn(`WhatsApp saved contacts sync failed for account ${account.id}`);
      });
      while (!signal.aborted) {
        await wait(Math.max(0, (this.labelRetryAt.get(account.id) ?? 0) - Date.now()));
        try {
          await this.syncAppState(signal, async () => {
            // Set before the attempt, so an attempt cut off by a disconnection also waits its turn.
            this.labelRetryAt.set(account.id, Date.now() + LABEL_RETRY_MS);
            await importLabels();
          });
          this.labelRetryAt.delete(account.id);
          return;
        } catch {
          this.logger.warn(`WhatsApp label import failed for account ${account.id}`);
        }
      }
    };
    const contactEvent = (contact: { id?: string; lid?: string; phoneNumber?: string; name?: string; notify?: string }): ProviderEvent => ({
      type: 'wa.contact', accountId: account.id, tenantId: account.tenantId,
      contact: { id: contact.id ?? '', lid: contact.lid, jid: contact.phoneNumber, name: contact.name, notify: contact.notify } });
    const publishContact = (contact: Parameters<typeof contactEvent>[0]): void => {
      if (contact.id) notify(contactEvent(contact));
    };
    // A full contact list arrives as one event. Small batches keep it from holding up messages and lease renewal.
    let contactWrites = Promise.resolve();
    const publishContacts = (contacts: Parameters<typeof publishContact>[0][]): void => {
      contactWrites = contactWrites.then(async () => {
        for (let start = 0; start < contacts.length; start += CONTACT_BATCH) {
          await Promise.all(contacts.slice(start, start + CONTACT_BATCH).filter(contact => contact.id).map(contact =>
            emit(contactEvent(contact)).catch(() => this.logger.warn('Session event rejected'))));
        }
      });
      track(contactWrites);
    };
    // Baileys confirms a message to WhatsApp before releasing it from its memory buffer, and releases the buffer only
    // when the offline backlog ends. A backlog that never ends would hold messages until a restart loses them.
    const release = setInterval(() => { if (socket.ev.isBuffering()) socket.ev.flush(); }, EVENT_RELEASE_INTERVAL_MS);
    release.unref();
    socket.ev.on('creds.update', () => {
      credentialsWrite = credentialsWrite.then(saveCreds).catch(() => this.logger.warn('Credential write rejected'));
    });
    socket.ev.on('connection.update', update => {
      if (update.qr) {
        this.logger.log(`WhatsApp QR code generated for account ${account.id}`);
        notify({ type: 'wa.qr', accountId: account.id, tenantId: account.tenantId, qr: update.qr });
      }
      if (update.connection === 'open') {
        notify({ type: 'wa.connection', accountId: account.id, tenantId: account.tenantId, status: 'connected', phoneNumber: socket.user?.id,
          ownJid: socket.user?.id ? jidNormalizedUser(socket.user.id) : undefined,
          ownLid: socket.user?.lid ? jidNormalizedUser(socket.user.lid) : undefined });
        if (!syncFullHistory && !this.contactSyncs.has(socket)) {
          this.contactSyncs.add(socket);
          // Rejects only when the connection closes during a wait.
          void syncSavedState().catch(() => {});
        }
        void (async () => {
          try {
            const participating = await socket.groupFetchAllParticipating();
            for (const group of Object.values(participating)) {
              if (group.id && group.subject) {
                publishContact({ id: group.id, name: group.subject });
              }
            }
          } catch {
            this.logger.warn('Failed to fetch participating groups on connect');
          }
        })();
      }
      if (update.connection === 'close') {
        historySession.abort();
        const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        this.logger.log(`WhatsApp connection closed for account ${account.id} with status code ${code}`);
        if (code === DisconnectReason.loggedOut) {
          this.initialHistory.clear(account.id);
          notify({ type: 'wa.connection', accountId: account.id, tenantId: account.tenantId, status: 'logged_out' });
        } else {
          notify({ type: 'wa.connection', accountId: account.id, tenantId: account.tenantId, status: 'disconnected' });
        }
      }
    });
    socket.ev.on('messages.upsert', update => {
      for (const message of update.messages) {
        if (message.key.id && message.message) {
          const fromMe = Boolean(message.key.fromMe);
          this.cacheMessage(account.id, message.key.id, message.message, fromMe);
          track(this.saveRawMessageToDb(account.id, message.key.id, message.message, fromMe));
        }
      }
      for (const message of update.messages) this.rememberPoll(account.id, message, socket.user?.id);
      for (const message of update.messages) {
        try {
          const normalized = this.normalizeMessage(account.id, account.tenantId, message, socket.user?.id, socket.user?.lid);
          if (normalized) notify({ type: 'wa.message.in', accountId: account.id, tenantId: account.tenantId, message: normalized });
        } catch {
          this.logger.error('Message normalization failed');
        }
      }
    });
    socket.ev.on('messaging-history.set', importHistory);
    socket.ev.on('contacts.upsert', publishContacts);
    socket.ev.on('contacts.update', publishContacts);
    socket.ev.on('groups.upsert', groups => {
      for (const group of groups) {
        if (group.id && group.subject) {
          publishContact({ id: group.id, name: group.subject });
        }
      }
    });
    socket.ev.on('groups.update', updates => {
      for (const group of updates) {
        if (group.id && group.subject) {
          publishContact({ id: group.id, name: group.subject });
        }
      }
    });
    socket.ev.on('chats.upsert', chats => {
      for (const chat of chats) {
        const contact = contactFromChat(chat);
        if (contact) publishContact({ ...contact, phoneNumber: contact.jid });
        const readState = chatReadStateFromUpdate(chat);
        if (readState) {
          notify({ type: 'wa.chat.read_state', accountId: account.id, tenantId: account.tenantId,
            ...readState });
        }
      }
    });
    socket.ev.on('chats.update', chats => {
      for (const chat of chats) {
        const contact = contactFromChat(chat);
        if (contact) publishContact({ ...contact, phoneNumber: contact.jid });
        const readState = chatReadStateFromUpdate(chat);
        if (readState) {
          notify({ type: 'wa.chat.read_state', accountId: account.id, tenantId: account.tenantId,
            ...readState });
        }
      }
    });
    socket.ev.on('labels.edit', label => {
      notifyLabel({ type: 'wa.label', accountId: account.id, tenantId: account.tenantId, label: {
        id: label.id, name: label.name ?? undefined, color: label.color ?? undefined, type: label.type,
        order: label.orderIndex, active: label.isActive, deleted: Boolean(label.deleted) } });
    });
    socket.ev.on('labels.association', ({ association, type }) => {
      if (association.type !== LabelAssociationType.Chat) return;
      notifyLabel({ type: 'wa.label.chat', accountId: account.id, tenantId: account.tenantId, labelId: association.labelId,
        chatId: jidNormalizedUser(association.chatId), labeled: type === 'add' });
    });
    socket.ev.on('lid-mapping.update', ({ lid, pn }) => {
      publishContact({ id: lid, lid, phoneNumber: pn });
    });
    socket.ev.on('messages.update', updates => {
      for (const item of updates) {
        if (!item.key.id || item.update.status == null) continue;
        if (item.update.status === proto.WebMessageInfo.Status.PENDING) continue;
        const status = item.update.status >= proto.WebMessageInfo.Status.READ ? 'read'
          : item.update.status >= proto.WebMessageInfo.Status.DELIVERY_ACK ? 'delivered'
          : item.update.status >= proto.WebMessageInfo.Status.SERVER_ACK ? 'sent' : 'failed';
        notify({ type: 'wa.message.status', accountId: account.id, tenantId: account.tenantId, waMessageId: item.key.id, status });
      }
    });
    socket.ev.on('message-receipt.update', updates => {
      for (const item of updates) {
        if (!item.key.id) continue;
        const status = item.receipt.readTimestamp || item.receipt.playedTimestamp ? 'read'
          : item.receipt.receiptTimestamp ? 'delivered' : null;
        if (status) notify({ type: 'wa.message.status', accountId: account.id, tenantId: account.tenantId,
          waMessageId: item.key.id, status });
      }
    });
    socket.ev.on('call', calls => {
      for (const call of calls) {
        const status = call.status === 'offer' || call.status === 'ringing' ? 'ringing'
          : call.status === 'timeout' ? 'missed' : call.status === 'reject' ? 'rejected'
          : call.status === 'accept' ? 'accepted' : 'ended';
        notify({ type: 'wa.call', tenantId: account.tenantId, accountId: account.id,
          waCallId: call.id, waId: jidNormalizedUser(call.chatId), direction: areJidsSameUser(call.from, socket.user?.id) ? 'out' : 'in',
          isVideo: Boolean(call.isVideo), status, startedAt: call.date.toISOString() });
      }
    });
    return { drain: async () => {
      clearInterval(release);
      socket.ev.flush();
      await Promise.race([Promise.allSettled(deliveries), delay(DRAIN_TIMEOUT_MS, undefined, { ref: false })]);
    }, close: async () => {
      clearInterval(release);
      historySession.abort();
      if (this.sockets.get(account.id) === socket) this.sockets.delete(account.id);
      this.clearPolls(account.id);
      void socket.end(undefined);
      await Promise.all([credentialsWrite, historyDownloads]);
      await historyWrites;
    } };
  }

  private async replayAcceptedHistory(
    account: ProviderAccount, acceptedIds: string[], signal: AbortSignal,
    queueHistory: (notification: proto.Message.IHistorySyncNotification) => Promise<void>
  ): Promise<void> {
    const db = this.connection?.db;
    if (!db || !acceptedIds.length || signal.aborted) return;
    const accountId = new Types.ObjectId(account.id);
    const tenantId = new Types.ObjectId(account.tenantId);
    if (!await db.collection('whatsapp_accounts').findOne({ _id: accountId, tenantId }, { projection: { _id: 1 } })) return;
    const records = db.collection('wa_raw_messages').find({ accountId, id: { $in: acceptedIds },
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60_000) } }, { projection: { raw: 1 } }).sort({ createdAt: 1, _id: 1 });
    for await (const record of records) {
      if (signal.aborted) return;
      if (typeof record['raw'] !== 'string') continue;
      try {
        const message = JSON.parse(record['raw'], BufferJSON.reviver) as proto.IMessage;
        const notification = getHistoryMsg(message);
        if (notification) await queueHistory(notification);
      } catch {
        this.logger.warn(`Unable to replay cached WhatsApp history for account ${account.id}`);
      }
    }
  }

  /** Collects failed decryptions, then tells redeliveries of stored messages apart from ones the inbox never received. */
  private noteUndecryptable(account: ProviderAccount, key: WAMessageKey, reason: string, own?: { id?: string; lid?: string }): void {
    if (!key.id) return;
    let pending = this.undecryptable.get(account.id);
    if (!pending) {
      const batch = pending = new Map<string, UndecryptableMessage>();
      this.undecryptable.set(account.id, batch);
      // Give WhatsApp time to resend a readable copy before calling a message lost.
      setTimeout(() => {
        this.undecryptable.delete(account.id);
        void this.reportUndecryptable(account, batch).catch(() => this.logger.warn('Undecryptable message lookup failed'));
      }, 20_000).unref();
    }
    const jid = key.remoteJid ?? '';
    const chat = jid.endsWith('@g.us') ? 'group' : jid === 'status@broadcast' ? 'status'
      : jid.endsWith('@newsletter') ? 'newsletter'
      : [own?.id, own?.lid].some(id => id && areJidsSameUser(id, jid)) ? 'own device' : 'direct';
    pending.set(key.id, { chat, direction: key.fromMe ? 'out' : 'in', reason });
  }

  private async reportUndecryptable(account: ProviderAccount, batch: Map<string, UndecryptableMessage>): Promise<void> {
    const db = this.connection?.db;
    if (!db) return;
    const accountId = new Types.ObjectId(account.id);
    const ids = [...batch.keys()];
    const [messages, raw] = await Promise.all([
      db.collection('messages').find({ tenantId: new Types.ObjectId(account.tenantId), accountId, waMessageId: { $in: ids } },
        { projection: { waMessageId: 1 } }).toArray(),
      db.collection('wa_raw_messages').find({ accountId, id: { $in: ids } }, { projection: { id: 1 } }).toArray()
    ]);
    const stored = new Set(messages.map(row => String(row['waMessageId'])));
    const readBefore = new Set(raw.map(row => String(row['id'])));
    if (stored.size) this.logger.log(`Ignored ${stored.size} redelivered WhatsApp messages already stored for account ${account.id}`);
    for (const [id, { chat, direction, reason }] of batch) {
      if (stored.has(id)) continue;
      const detail = `WhatsApp message ${id} (${chat}, ${direction}) for account ${account.id}: ${reason}`;
      // Own-device traffic is protocol data (key shares, history notices), never a customer message.
      if (chat === 'own device') this.logger.debug(`Ignored own-device ${detail}`);
      else if (readBefore.has(id)) this.logger.warn(`Decrypted earlier but missing from the inbox: ${detail}`);
      else this.logger.warn(`Could not decrypt ${detail}`);
    }
  }

  async logout(account: ProviderAccount): Promise<void> {
    this.initialHistory.clear(account.id);
    this.clearPolls(account.id);
    await this.sockets.get(account.id)?.logout();
  }

  private pollKey(accountId: string, jid: string, messageId: string): string {
    return `${accountId}:${jid}:${messageId}`;
  }

  private rememberPoll(accountId: string, message: WAMessage, ownJid?: string): void {
    const jid = message.key.remoteJid;
    const id = message.key.id;
    if (!jid || !id) return;
    const content = extractMessageContent(message.message) ?? message.message;
    if (!content) return;
    const poll = content.pollCreationMessage ?? content.pollCreationMessageV2 ?? content.pollCreationMessageV3;
    if (!poll) return;
    const secret = content.messageContextInfo?.messageSecret ?? poll.encKey;
    if (!secret?.length) return;
    this.polls.set(this.pollKey(accountId, jid, id), {
      creatorJid: getKeyAuthor(message.key, ownJid), secret,
      options: (poll.options ?? []).flatMap((option, index) => option.optionName
        ? [{ id: option.optionHash || String(index), text: option.optionName }] : [])
    });
  }

  private normalizeMessage(accountId: string, tenantId: string, message: WAMessage, ownJid?: string, ownLid?: string) {
    const normalized = normalizeBaileysMessage(accountId, tenantId, message, ownJid, ownLid);
    const content = extractMessageContent(message.message) ?? message.message;
    const update = content?.pollUpdateMessage;
    const pollId = update?.pollCreationMessageKey?.id;
    const pollJid = update?.pollCreationMessageKey?.remoteJid ?? message.key.remoteJid;
    if (!normalized?.pollVote || !update?.vote || !pollId || !pollJid) return normalized;
    const poll = this.polls.get(this.pollKey(accountId, pollJid, pollId));
    if (!poll) return normalized;
    try {
      const decrypted = decryptPollVote(update.vote, { pollCreatorJid: poll.creatorJid, pollMsgId: pollId,
        pollEncKey: poll.secret, voterJid: getKeyAuthor(message.key, ownJid) });
      const selectedHashes = (decrypted.selectedOptions ?? []).map(value => Buffer.from(value).toString('base64'));
      const selectedOptions = selectedHashes.flatMap(hash => {
        const bytes = Buffer.from(hash, 'base64');
        const variants = new Set([hash, bytes.toString('base64url'), bytes.toString('hex'), bytes.toString('utf8')]);
        const label = poll.options.find(option => variants.has(option.id))?.text;
        return label ? [label] : [];
      });
      normalized.pollVote = { targetWaMessageId: pollId, selectedOptions, selectedOptionHashes: selectedHashes };
      delete normalized.pollVote.encryptedPayloadBase64;
      delete normalized.pollVote.encryptedIvBase64;
    } catch {
      this.logger.warn(`Unable to decrypt poll vote for account ${accountId}`);
    }
    return normalized;
  }

  private clearPolls(accountId: string): void {
    for (const key of this.polls.keys()) if (key.startsWith(`${accountId}:`)) this.polls.delete(key);
  }

  private async processHistoryData(
    history: HistoryBatch,
    account: ProviderAccount,
    emit: (event: ProviderEvent) => Promise<void>,
    signal: AbortSignal,
    ownJid?: string,
    ownLid?: string
  ): Promise<void> {
    if (!history.chats.length && !history.contacts.length && !history.messages.length) return;
    const { id: accountId, tenantId } = account;
    let failed = 0;
    let processed = 0;
    const publish = async (event: ProviderEvent): Promise<boolean> => {
      if (signal.aborted) return false;
      try {
        await emit(event);
        return true;
      } catch {
        failed++;
        return false;
      }
    };
    for (const contact of history.contacts) {
      if (signal.aborted) return;
      if (contact.id) await publish({ type: 'wa.contact', accountId, tenantId, contact });
    }
    for (const chat of history.chats) {
      if (signal.aborted) return;
      const contact = contactFromChat(chat);
      if (!contact) continue;
      const timestampMs = Number(chat.conversationTimestamp ?? chat.lastMsgTimestamp) * 1000;
      const historyChat = history.syncType !== proto.HistorySync.HistorySyncType.ON_DEMAND
        ? { timestamp: new Date(Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : 0),
          unreadCount: Math.max(chat.unreadCount ?? 0, 0) }
        : undefined;
      await publish({ type: 'wa.contact', accountId, tenantId, contact, historyChat });
    }
    for (const message of history.messages) {
      if (message?.key?.id) this.rememberPoll(accountId, message, ownJid);
    }
    const messagesByChat = new Map<string, WAMessage[]>();
    for (const message of history.messages) {
      if (!message?.key?.id) continue;
      const chatId = message.key.remoteJid ?? message.key.participant ?? message.key.id;
      const messages = messagesByChat.get(chatId) ?? [];
      messages.push(message);
      messagesByChat.set(chatId, messages);
    }
    const chatMessages = [...messagesByChat.values()];
    let nextChat = 0;
    const processNextChat = async (): Promise<void> => {
      while (!signal.aborted) {
        const messages = chatMessages[nextChat++];
        if (!messages) return;
        for (const message of messages) {
          if (signal.aborted) return;
          const id = message.key.id;
          if (!id) continue;
          try {
            const normalized = this.normalizeMessage(accountId, tenantId, message, ownJid, ownLid);
            if (!normalized) continue;
            if (message.message) {
              const fromMe = Boolean(message.key.fromMe);
              this.cacheMessage(accountId, id, message.message, fromMe);
              await this.saveRawMessageToDb(accountId, id, message.message, fromMe);
            }
            if (await publish({ type: 'wa.message.in', accountId, tenantId, message: { ...normalized, history: true } })) {
              processed++;
              if (processed === 1 || processed % 250 === 0) {
                this.logger.log(`WhatsApp history progress for account ${accountId}: ${processed}/${history.messages.length} messages processed`);
              }
            }
          } catch {
            failed++;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, chatMessages.length) }, processNextChat));
    this.initialHistory.historyReceived(accountId, history.messages.length);
    this.logger.log(`WhatsApp history batch for account ${accountId}: ${history.chats.length} chats, ${processed}/${history.messages.length} messages processed, ${failed} failed events`);
  }

  async syncHistory(account: ProviderAccount, targets: HistorySyncTarget[]): Promise<number> {
    const socket = this.socket(account);
    const session = this.historySessions.get(socket);
    if (!session || session.signal.aborted) throw new Error('ACCOUNT_NOT_RUNNING');
    const { signal } = session;
    if (this.importingHistory.has(socket)) return 0;
    this.importingHistory.add(socket);
    try {
      await session.replay();
      this.logger.log(`Requesting older WhatsApp history for ${targets.length} conversations`);
      let failed = 0;
      const received = await pageHistory(socket, targets, signal, () => { failed++; });
      this.logger.log(`WhatsApp history for account ${account.id}: ${received} page responses, ${failed} failed requests`);
      return received;
    } finally {
      this.importingHistory.delete(socket);
    }
  }

  async downloadMedia(account: ProviderAccount, inbound: NormalizedInboundMessage): Promise<Buffer> {
    const source = inbound.mediaSource;
    if (!source) throw new Error('Media source missing');
    return downloadBaileysMedia(source, async () => {
      const media = {
        mediaKey: Buffer.from(source.mediaKeyBase64 ?? '', 'base64'),
        directPath: source.directPath,
        url: source.url
      };
      const message: WAMessage = {
        key: { remoteJid: inbound.raw?.remoteJid ?? inbound.waId,
          id: inbound.waMessageId, fromMe: inbound.direction === 'out' },
        message: source.kind === 'image' ? { imageMessage: media }
          : source.kind === 'video' ? { videoMessage: media }
          : source.kind === 'audio' ? { audioMessage: media }
          : source.kind === 'document' ? { documentMessage: media }
          : { stickerMessage: media }
      };
      const updated = await this.socket(account).updateMediaMessage(message);
      const refreshed = extractMessageContent(updated.message) ?? updated.message;
      const details = refreshed?.imageMessage ?? refreshed?.videoMessage ?? refreshed?.audioMessage ??
        refreshed?.documentMessage ?? refreshed?.stickerMessage;
      if (!details?.directPath && !details?.url) throw new Error('WhatsApp did not return a refreshed media path');
      return { ...source, directPath: details.directPath ?? undefined, url: details.url ?? undefined };
    }, this.shutdown);
  }

  private socket(account: ProviderAccount): WASocket {
    const socket = this.sockets.get(account.id);
    if (!socket) throw new Error('ACCOUNT_NOT_RUNNING');
    return socket;
  }

  async fetchProfilePicture(account: ProviderAccount, jid: string): Promise<Buffer | null> {
    let url: string | undefined;
    try { url = await this.socket(account).profilePictureUrl(jid, 'preview', 8000); }
    catch (error) {
      const code = (error as { output?: { statusCode?: number } })?.output?.statusCode;
      if (code === 404 || code === 401 || code === 403) return null;
      throw error;
    }
    if (!url) return null;
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !/(^|\.)(whatsapp\.net|fbcdn\.net)$/.test(parsed.hostname)) {
      throw new Error('Unexpected profile picture host');
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (response.status === 404 || response.status === 403) return null;
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 2_000_000) throw new Error('Profile picture download failed');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 2_000_000) throw new Error('Profile picture too large');
    return bytes;
  }

  async fetchContactDetails(account: ProviderAccount, jids: string[]): Promise<{ about: string | null; commonGroups: { id: string; name: string }[]; subject?: string | null }> {
    const socket = this.socket(account);
    const identity = jids.filter(Boolean);
    const isGroup = identity[0]?.endsWith('@g.us');
    if (isGroup) {
      try {
        const metadata = await socket.groupMetadata(identity[0]!);
        return { about: metadata.desc ?? null, commonGroups: [], subject: metadata.subject ?? null };
      } catch {
        return { about: null, commonGroups: [], subject: null };
      }
    }
    const [statuses, groups] = await Promise.all([
      socket.fetchStatus(identity[0]!).catch(() => undefined),
      socket.groupFetchAllParticipating().catch(() => ({}))
    ]);
    const status = statuses?.find(item => identity.some(jid => areJidsSameUser(item.id, jid)))?.status;
    const about = status && typeof status === 'object' && 'status' in status && typeof status.status === 'string'
      ? status.status : null;
    const commonGroups = Object.values(groups).filter(group => group.participants.some(participant =>
      identity.some(jid => [participant.id, participant.phoneNumber, participant.lid].some(value =>
        value && areJidsSameUser(value, jid))))).map(group => ({ id: group.id, name: group.subject }));
    return { about, commonGroups };
  }

  private key(key: ProviderMessageKey): WAMessageKey {
    return { remoteJid: key.jid, id: key.id, fromMe: key.fromMe, participant: key.participant };
  }

  async send(account: ProviderAccount, request: ProviderSendRequest): Promise<string> {
    const { input } = request;
    const bytes = request.media ? Buffer.from(request.media) : undefined;
    const forwardedContext = request.forwarded ? { isForwarded: true, forwardingScore: 1 } : undefined;
    let content: AnyMessageContent;
    switch (input.type) {
      case 'text': content = { text: input.text, mentions: input.mentions, contextInfo: forwardedContext }; break;
      case 'image': if (!bytes) throw new Error('MEDIA_MISSING'); content = { image: bytes, mimetype: request.mimeType ?? 'image/jpeg', caption: input.caption, viewOnce: input.viewOnce,
        mentions: input.mentions, contextInfo: forwardedContext }; break;
      case 'video': if (!bytes) throw new Error('MEDIA_MISSING'); content = { video: bytes, mimetype: request.mimeType ?? 'video/mp4', caption: input.caption, gifPlayback: input.gif,
        viewOnce: input.viewOnce, mentions: input.mentions, contextInfo: forwardedContext }; break;
      case 'audio': if (!bytes) throw new Error('MEDIA_MISSING'); content = { audio: bytes, mimetype: request.mimeType ?? 'audio/mpeg', ptt: false }; break;
      case 'voice': {
        if (!bytes) throw new Error('MEDIA_MISSING');
        const waveform = this.extractWaveform(bytes);
        content = { audio: bytes, mimetype: 'audio/ogg; codecs=opus', ptt: true, waveform } as unknown as AnyMessageContent;
        break;
      }
      case 'document': if (!bytes) throw new Error('MEDIA_MISSING'); content = { document: bytes, mimetype: request.mimeType ?? 'application/octet-stream',
        fileName: input.fileName ?? request.fileName, caption: input.caption, contextInfo: forwardedContext }; break;
      case 'sticker': if (!bytes) throw new Error('MEDIA_MISSING'); content = { sticker: bytes, mimetype: 'image/webp' }; break;
      case 'location': content = { location: { degreesLatitude: input.lat, degreesLongitude: input.lng, name: input.name, address: input.address } }; break;
      case 'contacts': content = { contacts: { displayName: input.contacts[0]?.name, contacts: input.contacts.map(card => ({
        displayName: card.name, vcard: card.vcard ?? `BEGIN:VCARD\nVERSION:3.0\nFN:${card.name}\n${card.phones.map(phone => `TEL:${phone}`).join('\n')}\nEND:VCARD`
      })) } }; break;
      case 'reaction': if (!request.target) throw new Error('TARGET_MISSING'); content = { react: { key: this.key(request.target), text: input.emoji } }; break;
      case 'poll': content = { poll: { name: input.question, values: input.options, selectableCount: input.selectableCount }, mentions: input.mentions,
        contextInfo: forwardedContext }; break;
      default: throw new Error('UNSUPPORTED_BY_PROVIDER');
    }
    const quoted = request.quoted ? { key: this.key(request.quoted), message: { conversation: request.quotedText ?? '' } } as WAMessage : undefined;
    const messageId = request.messageId?.startsWith('3EB0') ? request.messageId : undefined;
    const socket = this.socket(account);
    let destinationJid = request.jid;
    if (/^[1-9]\d+@s\.whatsapp\.net$/.test(destinationJid)) {
      let results: Awaited<ReturnType<WASocket['onWhatsApp']>>;
      try {
        results = await socket.onWhatsApp(destinationJid);
      } catch {
        throw new Error('RECIPIENT_LOOKUP_FAILED');
      }
      if (!results) throw new Error('RECIPIENT_LOOKUP_FAILED');
      const recipient = results.find(result => result.exists && typeof result.jid === 'string');
      if (!recipient) throw new Error('RECIPIENT_NOT_REGISTERED');
      const lid = normalizeLid(await socket.signalRepository.lidMapping.getLIDForPN(recipient.jid).catch(() => null));
      if (lid) {
        // WhatsApp may require LID addressing for encryption sessions.
        // Publish the mapping before the outgoing echo reaches the inbox.
        await this.contactPublishers.get(socket)?.({ id: lid, lid, jid: request.jid });
      }
      destinationJid = lid ?? recipient.jid;
    }
    const sent = await socket.sendMessage(destinationJid, content, { messageId, quoted });
    if (!sent?.key.id) throw new Error('WA_SEND_NO_ID');
    if (sent.message) {
      this.cacheMessage(account.id, sent.key.id, sent.message, true);
      void this.saveRawMessageToDb(account.id, sent.key.id, sent.message, true);
    }
    return sent.key.id;
  }

  async edit(account: ProviderAccount, jid: string, key: ProviderMessageKey, text: string): Promise<void> {
    await this.socket(account).sendMessage(jid, { text, edit: this.key(key) });
  }

  async revoke(account: ProviderAccount, jid: string, key: ProviderMessageKey): Promise<void> {
    await this.socket(account).sendMessage(jid, { delete: this.key(key) });
  }

  private extractWaveform(buffer: Uint8Array): Uint8Array {
    const packetSizes: number[] = [];
    let pos = 0;
    while (pos < buffer.length - 27) {
      if (buffer[pos] === 0x4f && buffer[pos + 1] === 0x67 && buffer[pos + 2] === 0x67 && buffer[pos + 3] === 0x53) {
        const pageSegments = buffer[pos + 26] ?? 0;
        let segTablePos = pos + 27;
        let packetSize = 0;
        for (let i = 0; i < pageSegments && segTablePos < buffer.length; i++) {
          const segLen = buffer[segTablePos++] ?? 0;
          packetSize += segLen;
          if (segLen < 255) {
            if (packetSize > 0) packetSizes.push(packetSize);
            packetSize = 0;
          }
        }
        pos = segTablePos;
      } else {
        pos++;
      }
    }

    const samples = 64;
    const waveform = new Uint8Array(samples);
    if (packetSizes.length >= 2) {
      const step = packetSizes.length / samples;
      const max = Math.max(...packetSizes, 1);
      for (let i = 0; i < samples; i++) {
        const idx = Math.min(packetSizes.length - 1, Math.floor(i * step));
        const val = packetSizes[idx] ?? 0;
        waveform[i] = Math.min(100, Math.max(5, Math.round((val / max) * 95 + 5)));
      }
    } else {
      for (let i = 0; i < samples; i++) {
        waveform[i] = Math.round(20 + 35 * Math.sin((i / samples) * Math.PI));
      }
    }
    return waveform;
  }

  async markRead(account: ProviderAccount, keys: ProviderMessageKey[]): Promise<void> {
    await this.socket(account).readMessages(keys.map(key => this.key(key)));
  }
}
