import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import makeWASocket, {
  type AnyMessageContent, areJidsSameUser, type BinaryNode, Browsers, BufferJSON, DisconnectReason, extractMessageContent,
  jidNormalizedUser, LabelAssociationType, makeCacheableSignalKeyStore, proto, type UserFacingSocketConfig, type WAMessage, type WASocket,
} from '@whiskeysockets/baileys';
import { setTimeout as delay } from 'node:timers/promises';
import { MessageContentType, MessageStatus } from '../../../modules/inbox/entities/message.entity';
import {
  type CloseReason, type MediaSource, type OutgoingMessage, PermanentSendError, type ProviderAccount, type ProviderEvent,
  type ProviderHost, type ProviderSession, type ReceivedMessage, type WhatsAppProvider,
} from '../whatsapp-provider';
import { AuthStateStore } from './auth-state.store';
import { downloadMedia } from './media-downloader';
import { contentOf } from './normalize-message';
import { waveformOf } from './waveform';
import { WhatsAppWebVersion } from './web-version';

type SocketLogger = NonNullable<UserFacingSocketConfig['logger']>;

const RELEASE_MS = 3_000;
const DRAIN_MS = 5_000;
const ACK_MS = 30_000;
const READ_LABELS_MS = 5 * 60_000;
/** WhatsApp gave no permission to write to this person, for example because the number is restricted. */
const REFUSED_ACKS = new Set(['463', '479']);

const quiet = () => undefined;

/** Baileys logs session keys and message content, so only the short description of an error is passed on. */
export function protocolLogger(report: (text: string) => void): SocketLogger {
  const logger: SocketLogger = {
    level: 'silent',
    child: () => logger,
    trace: quiet, debug: quiet, info: quiet, warn: quiet,
    error: (details: unknown, text?: string) => {
      const { key, err, error } = (details ?? {}) as {
        key?: { id?: string }; err?: { message?: string }; error?: { message?: string };
      };
      // A failed key change is reported again by the operation it belongs to.
      if (text?.startsWith('transactWith failed')) return;
      const reason = (err?.message ?? error?.message ?? 'unknown reason').replace(/https?:\S+/g, '[url]').slice(0, 200);
      report(`${text ?? 'protocol error'}${key?.id ? ` (${key.id})` : ''}: ${reason}`);
    },
  };
  return logger;
}

const isPhone = (jid?: string | null): jid is string => /^[1-9]\d{5,15}(:\d+)?@s\.whatsapp\.net$/.test(jid ?? '');
const isHidden = (jid?: string | null): jid is string => /^\d+(:\d+)?@lid$/.test(jid ?? '');
const userOf = (jid: string) => jidNormalizedUser(jid).split('@')[0];
const addressOf = (jid: string) => (isPhone(jid) ? `+${userOf(jid)}` : `lid:${userOf(jid)}`);

/** The other kinds are filled by the app itself, such as unread chats, groups and favorites. */
const { ListType } = proto.SyncActionValue.LabelEditAction;
const ownLists = new Set<number>([ListType.NONE, ListType.PREDEFINED, ListType.CUSTOM]);

const closeReasons: Record<number, CloseReason> = {
  [DisconnectReason.loggedOut]: 'logged_out',
  [DisconnectReason.forbidden]: 'banned',
  [DisconnectReason.restartRequired]: 'restart',
  [DisconnectReason.connectionReplaced]: 'replaced',
};

/** Links numbers as a device of the phone, like WhatsApp Web. This is not an official interface of WhatsApp. */
@Injectable()
export class BaileysProvider implements WhatsAppProvider, OnModuleDestroy {
  readonly capabilities: ReadonlySet<MessageContentType> = new Set(Object.values(MessageContentType));
  private readonly logger = new Logger(BaileysProvider.name);
  private readonly webVersion = new WhatsAppWebVersion();
  private readonly shutdown = new AbortController();

  constructor(private readonly auth: AuthStateStore) {}

  onModuleDestroy(): void {
    this.shutdown.abort();
  }

  forget(account: ProviderAccount, fencingToken: number): Promise<void> {
    return this.auth.forget(account, fencingToken);
  }

  async open(account: ProviderAccount, fencingToken: number, host: ProviderHost): Promise<ProviderSession> {
    const { state, saveCreds } = await this.auth.load(account, fencingToken);
    const version = await this.webVersion.resolve();
    const warn = (text: string) => this.logger.warn(`Number ${account.id}: ${text}`);
    const logger = protocolLogger(warn);

    const keys = makeCacheableSignalKeyStore(state.keys, logger);
    const closed = new AbortController();

    const socket = makeWASocket({
      ...(version ? { version } : {}),
      logger,
      auth: { creds: state.creds, keys },
      browser: Browsers.ubuntu('Hala CRM'),
      // The phone keeps showing its own notifications.
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
      shouldIgnoreJid: (jid) => /@(g\.us|broadcast|newsletter)$/.test(jid),
      // Baileys sends this again under our name, so it is given only our own messages.
      getMessage: async ({ id, fromMe }) => {
        const payload = id && fromMe ? await host.sentPayload(id).catch(() => null) : null;
        return payload ? (JSON.parse(payload, BufferJSON.reviver) as proto.IMessage) : undefined;
      },
    });

    // Events are handled one after the other, because their order matters.
    let queue = Promise.resolve();
    const emit = (find: () => Promise<ProviderEvent | null> | ProviderEvent | null): void => {
      queue = queue.then(async () => {
        const event = await find();
        if (event) await host.emit(event);
      }).catch((error) => warn(`an event was not handled: ${error?.message}`));
    };
    let labelQueue = Promise.resolve();
    let labelsRejected = false;
    const emitLabel = (find: () => Promise<ProviderEvent | null> | ProviderEvent | null): void => {
      labelQueue = labelQueue.then(async () => {
        const event = await find();
        if (event) await host.emit(event);
      }).catch((error) => {
        labelsRejected = true;
        warn(`a label was not handled: ${error?.message}`);
      });
    };
    let credentials = Promise.resolve();
    let showedCode = false;

    // Baileys confirms messages to WhatsApp while it still holds them, and may hold them until the whole
    // offline backlog has arrived. Releasing them often keeps a crash from losing them.
    const release = setInterval(() => socket.ev.isBuffering() && socket.ev.flush(), RELEASE_MS);
    release.unref();

    socket.ev.on('creds.update', () => {
      credentials = credentials.then(saveCreds).catch((error) => warn(`the session was not saved: ${error?.message}`));
    });
    socket.ev.on('connection.update', ({ qr, connection, lastDisconnect }) => {
      if (qr) {
        showedCode = true;
        emit(() => ({ type: 'qr', qr }));
      }
      if (connection === 'open') emit(() => ({ type: 'connected', phoneNumber: `+${userOf(socket.user!.id)}` }));
      if (connection === 'close') {
        const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        this.logger.log(`Number ${account.id} disconnected (${code ?? 'no code'})`);
        const codeExpired = showedCode && !state.creds.me;
        emit(async () => {
          // The next connection starts from what was saved.
          await credentials;
          return { type: 'closed', reason: closeReasons[code ?? 0] ?? (codeExpired ? 'qr_expired' : 'lost') };
        });
      }
    });
    socket.ev.on('messages.upsert', ({ messages }) => {
      for (const message of messages)
        emit(async () => {
          const received = await this.read(socket, message);
          return received && { type: 'message', message: received };
        });
    });
    const status = (id: string | null | undefined, isRead: boolean, isDelivered: boolean) => {
      if (id && (isRead || isDelivered))
        emit(() => ({ type: 'status', messageId: id, status: isRead ? MessageStatus.READ : MessageStatus.DELIVERED }));
    };
    socket.ev.on('messages.update', (updates) => {
      const { READ, DELIVERY_ACK } = proto.WebMessageInfo.Status;
      for (const { key, update } of updates)
        if (key.fromMe) status(key.id, (update.status ?? 0) >= READ, (update.status ?? 0) >= DELIVERY_ACK);
    });
    socket.ev.on('message-receipt.update', (updates) => {
      for (const { key, receipt } of updates)
        if (key.fromMe) status(key.id, Boolean(receipt.readTimestamp || receipt.playedTimestamp), Boolean(receipt.receiptTimestamp));
    });

    socket.ev.on('labels.edit', ({ id, name, color, deleted, type, isActive, orderIndex }) => {
      const hidden = isActive === false || !ownLists.has(type ?? ListType.NONE);
      emitLabel(() => ({ type: 'label', label: { id, name, color, position: orderIndex, hidden, deleted: Boolean(deleted) } }));
    });
    socket.ev.on('labels.association', ({ association, type }) => {
      if (association.type !== LabelAssociationType.Chat) return;
      const { chatId, labelId } = association;
      emitLabel(async () => {
        const addresses = await this.addressesOf(socket, chatId);
        return addresses.length ? { type: 'label_chat', labelId, addresses, labeled: type === 'add' } : null;
      });
    });
    socket.ev.on('lid-mapping.update', ({ lid, pn }) => {
      if (isHidden(lid) && isPhone(pn)) emitLabel(() => ({ type: 'same_person', addresses: [addressOf(pn), addressOf(lid)] }));
    });

    const readLabels = async (): Promise<void> => {
      labelsRejected = false;
      // WhatsApp repeats them only to a device that has no saved position in the list of changes.
      await keys.set({ 'app-state-sync-version': { regular: null } });
      const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(READ_LABELS_MS)]);
      await Promise.race([
        socket.resyncAppState(['regular'], false),
        new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('interrupted')), { once: true }); }),
      ]);
      await labelQueue;
      // Baileys reports no failure here, but saves a position only when it succeeds.
      const { regular } = await keys.get('app-state-sync-version', ['regular']);
      if (!regular?.version || labelsRejected || closed.signal.aborted) throw new Error('incomplete');
    };

    return {
      readLabels,
      send: (message) => this.send(socket, message),
      download: (source) => downloadMedia(source, () => this.renewLink(socket, source), this.shutdown.signal),
      logout: () => socket.logout(),
      close: async () => {
        clearInterval(release);
        socket.ev.flush();
        closed.abort();
        await Promise.race([Promise.all([queue, labelQueue]), delay(DRAIN_MS, undefined, { ref: false })]);
        void socket.end(undefined);
        await credentials;
      },
    };
  }

  /** The number and the hidden identity of a person, as far as they are known. Nothing for groups. */
  private async addressesOf(socket: WASocket, jid: string): Promise<string[]> {
    if (!isPhone(jid) && !isHidden(jid)) return [];
    const { lidMapping } = socket.signalRepository;
    const other = await (isPhone(jid) ? lidMapping.getLIDForPN(jid) : lidMapping.getPNForLID(jid)).catch(() => null);
    return [jid, other].filter((known) => isPhone(known) || isHidden(known)).map((known) => addressOf(known!));
  }

  /** The message as the inbox needs it, or null when it does not belong there. */
  private async read(socket: WASocket, message: WAMessage): Promise<ReceivedMessage | null> {
    const { remoteJid, remoteJidAlt, id, fromMe } = message.key;
    if (!id || (!isPhone(remoteJid) && !isHidden(remoteJid))) return null;
    if ([socket.user?.id, socket.user?.lid].some((own) => own && areJidsSameUser(own, remoteJid))) return null;
    const content = contentOf(message);
    if (!content) return null;

    // On messages from the phone the alternative address is our own.
    const alternative = fromMe ? undefined : remoteJidAlt;
    const phone = [remoteJid, alternative].find(isPhone)
      ?? (await socket.signalRepository.lidMapping.getPNForLID(remoteJid).catch(() => null));
    const seconds = Number(message.messageTimestamp?.toString() ?? 0);
    return {
      id,
      address: addressOf(isPhone(phone) ? phone : remoteJid),
      name: fromMe ? undefined : (message.pushName ?? undefined),
      outgoing: Boolean(fromMe),
      sentAt: seconds > 0 ? new Date(seconds * 1000) : new Date(),
      ...content,
    };
  }

  private async send(socket: WASocket, message: OutgoingMessage): Promise<string> {
    const jid = await this.recipient(socket, message.address);
    const content = contentToSend(message);
    const accepted = this.acceptance(socket, message.id);
    try {
      const sent = await socket.sendMessage(jid, content, { messageId: message.id });
      if (!sent?.message) throw new Error('WhatsApp gave no message back');
      await accepted.promise;
      return JSON.stringify(sent.message, BufferJSON.replacer);
    } finally {
      accepted.stop();
    }
  }

  /** Sending only writes to the connection. The answer of the server proves that the message is out. */
  private acceptance(socket: WASocket, messageId: string): { promise: Promise<void>; stop: () => void } {
    let stop = quiet as () => void;
    const promise = new Promise<void>((resolve, reject) => {
      const answer = ({ attrs }: BinaryNode) => {
        if (attrs.id !== messageId) return;
        if (!attrs.error) resolve();
        else reject(REFUSED_ACKS.has(attrs.error) ? new PermanentSendError('rejected') : new Error(`WhatsApp answered ${attrs.error}`));
      };
      const timer = setTimeout(() => reject(new Error('WhatsApp did not answer')), ACK_MS);
      socket.ws.on('CB:ack,class:message', answer);
      stop = () => {
        clearTimeout(timer);
        socket.ws.off('CB:ack,class:message', answer);
      };
    });
    // It may fail before anyone waits for it.
    promise.catch(quiet);
    return { promise, stop };
  }

  private async recipient(socket: WASocket, address: string): Promise<string> {
    if (address.startsWith('lid:')) return `${address.slice(4)}@lid`;
    const results = await socket.onWhatsApp(`${address.replace(/\D/g, '')}@s.whatsapp.net`);
    if (!results) throw new Error('The number could not be looked up');
    const found = results.find(({ exists, jid }) => exists && jid);
    if (!found) throw new PermanentSendError('not_on_whatsapp');
    const hidden = await socket.signalRepository.lidMapping.getLIDForPN(found.jid).catch(() => null);
    return hidden ? jidNormalizedUser(hidden) : found.jid;
  }

  private async renewLink(socket: WASocket, { message: { jid, id, fromMe }, key, path, url, kind }: MediaSource) {
    const media = { mediaKey: Buffer.from(key, 'base64'), directPath: path, url };
    const updated = await socket.updateMediaMessage({ key: { remoteJid: jid, id, fromMe }, message: { [`${kind}Message`]: media } });
    const content = extractMessageContent(updated.message) as Record<string, proto.Message.IImageMessage | undefined> | undefined;
    const fields = content?.[`${kind}Message`];
    return { path: fields?.directPath ?? undefined, url: fields?.url ?? undefined };
  }
}

function contentToSend({ type, text, media }: OutgoingMessage): AnyMessageContent {
  if (type === MessageContentType.TEXT) return { text };
  if (!media) throw new PermanentSendError('file_missing');
  const { bytes, mime: mimetype, name } = media;
  const caption = text || undefined;
  if (type === MessageContentType.IMAGE) return { image: bytes, mimetype, caption };
  if (type === MessageContentType.VIDEO) return { video: bytes, mimetype, caption };
  if (type === MessageContentType.DOCUMENT) return { document: bytes, mimetype, fileName: name, caption };
  if (mimetype !== 'audio/ogg') return { audio: bytes, mimetype };
  // Baileys reads the waveform, although its types leave it out.
  return { audio: bytes, mimetype: 'audio/ogg; codecs=opus', ptt: true, waveform: waveformOf(bytes) } as AnyMessageContent;
}
