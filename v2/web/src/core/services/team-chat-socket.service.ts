import { io, type Socket } from 'socket.io-client';
import { ENV } from '../config/env';
import {
  normalizeTeamConversation,
  normalizeTeamMessage,
  type TeamConversationItem,
  type TeamMessageItem,
} from '../api/team-chat.api';

export interface TeamChatSocketHandlers {
  onConnect?: () => void;
  onDisconnect?: () => void;
  onNewMessage?: (msg: TeamMessageItem) => void;
  onIncomingMessage?: (data: { conversationId: string; message: TeamMessageItem }) => void;
  onConversationCreated?: (conv: TeamConversationItem) => void;
  onMessagesRead?: (data: { conversationId: string; readerId: string; readAt: string }) => void;
  onPresenceChanged?: (data: { userId: string; isOnline: boolean; lastSeenAt: string }) => void;
  onUserTyping?: (data: { conversationId: string; userId: string; isTyping: boolean }) => void;
}

/**
 * Lightweight Socket.IO client for /team-chat realtime messaging,
 * typing indicators, read receipts, and presence updates.
 */
export class TeamChatSocketClient {
  private socket: Socket | null = null;
  private handlers: TeamChatSocketHandlers = {};

  setHandlers(handlers: TeamChatSocketHandlers): void {
    this.handlers = handlers;
  }

  connect(token: string): void {
    this.disconnect();
    try {
      const urlObj = new URL(ENV.apiUrl);
      const socketUrl = `${urlObj.protocol}//${urlObj.host}/team-chat`;

      this.socket = io(socketUrl, {
        auth: { token },
        transports: ['websocket', 'polling'],
      });

      this.socket.on('connect', () => {
        this.handlers.onConnect?.();
      });

      this.socket.on('disconnect', () => {
        this.handlers.onDisconnect?.();
      });

      this.socket.on('connect_error', () => {
        this.handlers.onDisconnect?.();
      });

      this.socket.on('new_team_message', (raw: unknown) => {
        this.handlers.onNewMessage?.(normalizeTeamMessage(raw));
      });

      this.socket.on('incoming_team_message', (raw: Record<string, unknown>) => {
        const msg = normalizeTeamMessage(raw?.message ?? raw);
        const convId = String(
          raw?.conversationId ?? raw?.conversation_id ?? msg.conversationId ?? '',
        );
        if (convId) {
          this.handlers.onIncomingMessage?.({ conversationId: convId, message: msg });
        }
      });

      this.socket.on('team_conversation_created', (raw: unknown) => {
        this.handlers.onConversationCreated?.(normalizeTeamConversation(raw));
      });

      this.socket.on(
        'team_messages_read',
        (data: { conversationId: string; readerId: string; readAt: string }) => {
          this.handlers.onMessagesRead?.(data);
        },
      );

      this.socket.on(
        'user_presence_changed',
        (data: { userId: string; isOnline: boolean; lastSeenAt: string }) => {
          this.handlers.onPresenceChanged?.(data);
        },
      );

      this.socket.on(
        'user_typing',
        (data: { conversationId: string; userId: string; isTyping: boolean }) => {
          this.handlers.onUserTyping?.(data);
        },
      );
    } catch {
      this.handlers.onDisconnect?.();
    }
  }

  joinConversation(conversationId: string): void {
    this.socket?.emit('join_conversation', { conversationId });
  }

  leaveConversation(conversationId: string): void {
    this.socket?.emit('leave_conversation', { conversationId });
  }

  sendTyping(conversationId: string, targetUserId: string, isTyping: boolean): void {
    this.socket?.emit('typing', { conversationId, targetUserId, isTyping });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
