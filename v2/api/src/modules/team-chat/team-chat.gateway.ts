import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { InjectRepository, Repository } from '../../database';
import { allowOrigin } from '../../config/cors';
import { SessionService } from '../session/session.service';
import { TeamConversation } from './entities/team-conversation.entity';
import { conversationMemberIds } from './conversation-members';

@WebSocketGateway({
  cors: { origin: allowOrigin },
  namespace: '/team-chat',
})
export class TeamChatGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Namespace;

  private readonly logger = new Logger(TeamChatGateway.name);

  // Map of socket ID to { tenantId, userId }
  private activeSockets = new Map<string, { tenantId: string; userId: string }>();
  // Set of connected user IDs
  private onlineUsers = new Map<string, number>(); // userId -> count of open sockets

  constructor(
    private readonly sessions: SessionService,
    @InjectRepository(TeamConversation)
    private readonly conversations: Repository<TeamConversation>,
  ) {}

  afterInit(server: Namespace) {
    server.use(this.sessions.socketMiddleware);
    this.sessions.watch(server);
  }

  handleConnection(client: Socket) {
    const { tenantId, userId } = client.data.user;
    this.logger.log(`[TeamChatGateway] User connected: ${userId} on tenant: ${tenantId}`);
    this.activeSockets.set(client.id, { tenantId, userId });

    // Join tenant room and personal user room
    void client.join(`tenant_${tenantId}`);
    void client.join(`user_${userId}`);

    // Track online status
    const currentCount = this.onlineUsers.get(userId) || 0;
    this.onlineUsers.set(userId, currentCount + 1);

    if (currentCount === 0) {
      // Broadcast online status to tenant
      this.emitUserPresence(tenantId, userId, true, new Date());
    }
  }

  handleDisconnect(client: Socket) {
    const userMeta = this.activeSockets.get(client.id);
    if (userMeta) {
      const { tenantId, userId } = userMeta;
      this.activeSockets.delete(client.id);

      const currentCount = (this.onlineUsers.get(userId) || 1) - 1;
      if (currentCount <= 0) {
        this.onlineUsers.delete(userId);
        this.emitUserPresence(tenantId, userId, false, new Date());
      } else {
        this.onlineUsers.set(userId, currentCount);
      }
      this.logger.log(`[TeamChatGateway] User disconnected: ${userId}`);
    }
  }

  isUserOnline(userId: string): boolean {
    return (this.onlineUsers.get(userId) || 0) > 0;
  }

  @SubscribeMessage('join_conversation')
  async handleJoinConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (typeof data?.conversationId !== 'string') return;
    if (!(await this.membersFor(client, data.conversationId))) return;
    void client.join(`conv_${data.conversationId}`);
  }

  @SubscribeMessage('leave_conversation')
  handleLeaveConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string },
  ) {
    if (data?.conversationId) {
      void client.leave(`conv_${data.conversationId}`);
    }
  }

  @SubscribeMessage('typing')
  async handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { conversationId: string; targetUserId: string; isTyping: boolean },
  ) {
    if (typeof data?.conversationId !== 'string') return;
    const members = await this.membersFor(client, data.conversationId);
    if (members?.includes(data.targetUserId)) {
      this.server.to(`user_${data.targetUserId}`).emit('user_typing', {
        conversationId: data.conversationId,
        userId: client.data.user.userId,
        isTyping: data.isTyping,
      });
    }
  }

  /** Member IDs when the connected user belongs to the conversation, otherwise null. */
  private async membersFor(client: Socket, conversationId: string): Promise<string[] | null> {
    const { tenantId, userId } = client.data.user;
    const conversation = await this.conversations.findOne({
      where: { id: conversationId, tenant_id: tenantId },
    });
    if (!conversation) return null;
    const members = conversationMemberIds(conversation);
    return members.includes(userId) ? members : null;
  }

  /**
   * Broadcast a new team message to the active conversation room
   * and directly to the target user's personal room for notification toast/badge.
   */
  emitNewTeamMessage(tenantId: string, conversationId: string, message: any, targetUserId: string) {
    // To active conversation room
    this.server.to(`conv_${conversationId}`).emit('new_team_message', message);
    // Directly to the recipient's personal room (for toast / badge count)
    this.server.to(`user_${targetUserId}`).emit('incoming_team_message', {
      conversationId,
      message,
    });
  }

  /**
   * Broadcast that messages in this conversation were read by readerId
   */
  emitMessagesRead(conversationId: string, readerId: string) {
    this.server.to(`conv_${conversationId}`).emit('team_messages_read', {
      conversationId,
      readerId,
      readAt: new Date(),
    });
  }

  /**
   * Broadcast user presence (online/offline)
   */
  emitUserPresence(tenantId: string, userId: string, isOnline: boolean, lastSeenAt: Date) {
    this.server.to(`tenant_${tenantId}`).emit('user_presence_changed', {
      userId,
      isOnline,
      lastSeenAt,
    });
  }
}
