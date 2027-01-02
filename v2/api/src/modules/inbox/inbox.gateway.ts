import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { allowOrigin } from '../../config/cors';
import { SessionService, SessionUser } from '../session/session.service';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { Message, messageView } from './entities/message.entity';
import { Conversation } from './entities/conversation.entity';

type Place = Pick<Conversation, 'tenant_id' | 'domain_id' | 'whatsapp_account_id'>;

const rooms = {
  user: (id: string) => `user_${id}`,
  /** Administrators, who see every conversation of the company. */
  company: (id: string) => `company_${id}`,
  /** Users allowed all numbers of a domain. */
  domain: (id: string) => `domain_${id}`,
  /** Users allowed one number, for its conversations in one domain. */
  account: (domainId: string, id: string) => `domain_${domainId}_account_${id}`,
};

function roomsOf({ id, tenantId, grants }: SessionUser): string[] {
  const own = rooms.user(id);
  if (!grants) return [own, rooms.company(tenantId)];
  return [
    own,
    ...grants.flatMap(({ domainId, accountIds }) =>
      accountIds ? accountIds.map((accountId) => rooms.account(domainId, accountId)) : [rooms.domain(domainId)],
    ),
  ];
}

/** Live events. Each one goes only to users who could also open the record through the API. */
@WebSocketGateway({
  cors: { origin: allowOrigin },
  namespace: '/inbox',
})
export class InboxGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  server: Namespace;

  constructor(private readonly sessions: SessionService) {}

  afterInit(server: Namespace) {
    server.use(this.sessions.socketMiddleware);
    this.sessions.watch(server, (client, user) => {
      const allowed = new Set(roomsOf(user));
      for (const room of client.rooms) if (room !== client.id && !allowed.has(room)) void client.leave(room);
      void client.join([...allowed]);
      // The open interface still shows what the user could see before.
      client.emit('access_changed');
    });
  }

  handleConnection(client: Socket) {
    void client.join(roomsOf(client.data.user));
  }

  emitLeadReminder(userIds: string[], reminder: any) {
    if (this.server && userIds.length) this.server.to(userIds.map(rooms.user)).emit('lead_reminder', reminder);
  }

  emitNewMessage(conversation: Place, message: Message) {
    // The interface shows only the chosen domain, so it needs to know where the message belongs.
    this.audience(conversation).emit('new_message', { ...messageView(message), domain_id: conversation.domain_id });
  }

  /** The file of the message has arrived, or will not. */
  emitMessageUpdated(conversation: Place, message: Message) {
    this.audience(conversation).emit('message_updated', messageView(message));
  }

  /** The connection of a number changed. The code to scan is not part of this. */
  emitAccountUpdated({ id, tenant_id, domain_id, connection, connection_error, phone_number }: WhatsappAccount) {
    this.audience({ tenant_id, domain_id, whatsapp_account_id: id }).emit('whatsapp_account_updated', {
      id, connection, connection_error, phone_number,
    });
  }

  /** The labels on the phone of a number changed; pages read them again. */
  emitLabelsUpdated({ id, tenant_id, domain_id }: WhatsappAccount) {
    this.audience({ tenant_id, domain_id, whatsapp_account_id: id }).emit('whatsapp_labels_updated', { id });
  }

  emitConversationUpdated(conversation: Conversation) {
    this.audience(conversation).emit('conversation_updated', conversation);
  }

  /** Conversations of this place came or went, so open pages read everything again. */
  emitAccessChanged(place: Place) {
    this.audience(place).emit('access_changed');
  }

  emitMessageStatusUpdated(
    conversation: Place,
    data: {
      messageId?: string;
      whatsappMessageId: string;
      status: string;
      conversationId?: string;
      error?: string;
    },
  ) {
    this.audience(conversation).emit('message_status_updated', data);
  }

  private audience({ tenant_id, domain_id, whatsapp_account_id }: Place) {
    return this.server.to([
      rooms.company(tenant_id),
      rooms.domain(domain_id),
      rooms.account(domain_id, whatsapp_account_id),
    ]);
  }
}
