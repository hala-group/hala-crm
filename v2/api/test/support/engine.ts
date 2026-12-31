import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { Database } from '../../src/database';
import { Customer } from '../../src/modules/customers/entities/customer.entity';
import { Conversation } from '../../src/modules/inbox/entities/conversation.entity';
import { Message, MessageContentType } from '../../src/modules/inbox/entities/message.entity';
import { ConversationOpener } from '../../src/modules/whatsapp/conversation-opener.service';
import { WhatsappAccount } from '../../src/modules/whatsapp/entities/whatsapp-account.entity';
import {
  WhatsappAuthKey, WhatsappEvent, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
} from '../../src/modules/whatsapp/entities/whatsapp-engine.entities';
import { EngineEvents } from '../../src/worker/events.service';
import { InboundService } from '../../src/worker/inbound.service';
import { LabelsService } from '../../src/worker/labels.service';
import { LeaseService } from '../../src/worker/lease.service';
import { OutboundService } from '../../src/worker/outbound.service';
import { AuthStateStore } from '../../src/worker/providers/baileys/auth-state.store';
import type {
  MediaSource, OutgoingMessage, ProviderAccount, ProviderEvent, ProviderHost, ProviderSession, ReceivedMessage, WhatsAppProvider,
} from '../../src/worker/providers/whatsapp-provider';
import { SessionManager } from '../../src/worker/session-manager.service';

/** Stands in for WhatsApp. Tests raise its events and decide how sending ends. */
export class FakeProvider implements WhatsAppProvider {
  readonly capabilities = new Set(Object.values(MessageContentType));
  readonly hosts = new Map<string, ProviderHost>();
  readonly sent: OutgoingMessage[] = [];
  readonly calls: string[] = [];
  onSend: (message: OutgoingMessage) => Promise<void> = async () => undefined;
  onOpen: () => Promise<void> = async () => undefined;
  onReadLabels: (account: ProviderAccount) => Promise<void> = async () => undefined;
  onDownload: (source: MediaSource) => Promise<Buffer> = async () => Buffer.from('file');

  async open(account: ProviderAccount, _token: number, host: ProviderHost): Promise<ProviderSession> {
    await this.onOpen();
    this.calls.push('open');
    this.hosts.set(account.id, host);
    return {
      send: async (message) => {
        await this.onSend(message);
        this.sent.push(message);
        return JSON.stringify({ sent: message.id });
      },
      download: (source) => this.onDownload(source),
      readLabels: () => this.onReadLabels(account),
      logout: async () => void this.calls.push('logout'),
      close: async () => void this.calls.push('close'),
    };
  }

  async forget(): Promise<void> {
    this.calls.push('forget');
  }

  emit(account: { id: string }, event: ProviderEvent): Promise<void> {
    return this.hosts.get(account.id)!.emit(event);
  }
}

/** The parts of an engine on a test database. Several of them act like several programs. */
export function testEngine(database: Database, provider = new FakeProvider(), key = randomBytes(32).toString('base64')) {
  const repository = database.repository.bind(database);
  const accounts = repository(WhatsappAccount);
  const conversations = repository(Conversation);
  const messages = repository(Message);
  const events = new EngineEvents(repository(WhatsappEvent));
  const leases = new LeaseService(repository(WhatsappLease));
  const opener = new ConversationOpener(conversations, repository(Customer));
  const inbound = new InboundService(accounts, conversations, messages, opener, events);
  const outbound = new OutboundService(messages, conversations, events, provider);
  outbound.pauseMs = { min: 0, max: 0 };
  const labels = new LabelsService(repository(WhatsappLabel), repository(WhatsappLabelChat), events);
  const sessions = new SessionManager(accounts, conversations, leases, inbound, outbound, labels, events, provider);
  sessions.labelsWaitMs = 0;
  const auth = new AuthStateStore(repository(WhatsappAuthKey), leases, { get: () => key } as unknown as ConfigService);
  return { provider, events, leases, opener, inbound, outbound, labels, sessions, auth };
}

export const receivedText = (id: string, values: Partial<ReceivedMessage> = {}): ReceivedMessage => ({
  id, address: '+13135550101', name: 'Lina', outgoing: false, sentAt: new Date(), type: MessageContentType.TEXT, text: id, ...values,
});
