import type { MessageContentType, MessageStatus } from '../../modules/inbox/entities/message.entity';

export interface ProviderAccount {
  id: string;
  tenantId: string;
}

/** Where WhatsApp keeps a file, and the key that decrypts it. */
export interface MediaSource {
  kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  mime: string;
  name?: string;
  size?: number;
  key: string;
  path?: string;
  url?: string;
  /** The message as its sender named it, to ask the phone for the file again when the link has expired. */
  message: { jid: string; id: string; fromMe: boolean };
}

export interface ReceivedMessage {
  id: string;
  /** The customer: a phone number with "+", or "lid:" and an identity when WhatsApp hides the number. */
  address: string;
  name?: string;
  /** Sent from the linked phone itself. */
  outgoing: boolean;
  sentAt: Date;
  type: MessageContentType;
  /** The text, or the caption of the file. */
  text: string;
  media?: MediaSource;
}

export interface OutgoingMessage {
  id: string;
  address: string;
  type: MessageContentType;
  text: string;
  media?: { bytes: Buffer; mime: string; name: string };
}

export type CloseReason =
  | 'lost'
  /** WhatsApp asks for a new connection right after a phone was linked. */
  | 'restart'
  | 'replaced'
  /** Nobody scanned the code in time. */
  | 'qr_expired'
  | 'logged_out'
  | 'banned';

/** A label or list in the app on the phone. */
export interface ProviderLabel {
  id: string;
  /** May be missing when the label is deleted. */
  name?: string;
  color?: number;
  position?: number;
  /** Filled by the app itself, or turned off. */
  hidden: boolean;
  deleted: boolean;
}

export type ProviderEvent =
  | { type: 'qr'; qr: string }
  | { type: 'connected'; phoneNumber: string }
  | { type: 'closed'; reason: CloseReason }
  | { type: 'message'; message: ReceivedMessage }
  | { type: 'status'; messageId: string; status: MessageStatus.DELIVERED | MessageStatus.READ }
  | { type: 'label'; label: ProviderLabel }
  /** `addresses` are all that is known of one person: the number, the hidden identity or both. */
  | { type: 'label_chat'; labelId: string; addresses: string[]; labeled: boolean }
  | { type: 'same_person'; addresses: string[] };

/** A message that will never go out, however often it is tried. */
export class PermanentSendError extends Error {
  constructor(readonly reason: 'not_on_whatsapp' | 'rejected' | 'file_missing' | 'unsupported') {
    super(reason);
  }
}

/** The saved session cannot be decrypted, so the phone must be linked again. */
export class UnreadableSessionError extends Error {}

export interface ProviderSession {
  /** Resolves once WhatsApp has accepted the message, with what `resendable` needs later. */
  send(message: OutgoingMessage): Promise<string>;
  download(source: MediaSource): Promise<Buffer>;
  /** Asks for the labels that existed before this device was linked. Resolves once all of them were handed over. */
  readLabels(): Promise<void>;
  /** Removes this device from the phone. */
  logout(): Promise<void>;
  /** Hands over the events it still holds, then disconnects. */
  close(): Promise<void>;
}

export interface ProviderHost {
  /** Called for one event at a time, in order. Labels have an order of their own, so that they never hold up messages. */
  emit(event: ProviderEvent): Promise<void>;
  /** The result of `send` for a message that a phone asks for again. */
  sentPayload(messageId: string): Promise<string | null>;
}

/** The only way to WhatsApp. Nothing else may use a WhatsApp library. */
export interface WhatsAppProvider {
  readonly capabilities: ReadonlySet<MessageContentType>;
  open(account: ProviderAccount, fencingToken: number, host: ProviderHost): Promise<ProviderSession>;
  /** Deletes the saved session of a number that is not connected. */
  forget(account: ProviderAccount, fencingToken: number): Promise<void>;
}
export const WHATSAPP_PROVIDER = Symbol('WhatsAppProvider');
