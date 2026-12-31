import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Contains, In, InjectRepository, Not, Repository } from '../../database';
import { TeamConversation } from './entities/team-conversation.entity';
import { TeamMessage, TeamMessageType } from './entities/team-message.entity';
import { isOnline, User } from '../users/entities/user.entity';
import { UserFile } from '../files/entities/user-file.entity';
import { TeamChatGateway } from './team-chat.gateway';
import { SendTeamMessageDto } from './dto/send-team-message.dto';
import { conversationMemberIds } from './conversation-members';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { fileStore } from '../../common/storage';

@Injectable()
export class TeamChatService {
  private readonly logger = new Logger(TeamChatService.name);

  constructor(
    @InjectRepository(TeamConversation)
    private readonly convRepo: Repository<TeamConversation>,
    @InjectRepository(TeamMessage)
    private readonly msgRepo: Repository<TeamMessage>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(UserFile)
    private readonly fileRepo: Repository<UserFile>,
    private readonly gateway: TeamChatGateway,
  ) {}

  private parseGroupMembers(raw: string | null | undefined, createdById?: string | null): string[] {
    let parsed: string[] = [];
    try {
      const value = raw ? JSON.parse(raw) : [];
      if (Array.isArray(value)) {
        parsed = value.map((v) => String(v)).filter(Boolean);
      }
    } catch {}
    if (createdById && !parsed.includes(createdById)) {
      parsed.push(createdById);
    }
    return Array.from(new Set(parsed));
  }

  private parseGroupUnreadMap(raw: string | null | undefined): Record<string, number> {
    try {
      const value = raw ? JSON.parse(raw) : {};
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const result: Record<string, number> = {};
        for (const [k, v] of Object.entries(value)) {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0) {
            result[k] = n;
          }
        }
        return result;
      }
    } catch {}
    return {};
  }

  /**
   * Get all conversations for current user with unread counts and other user info (Direct + Groups)
   */
  async getConversations(tenantId: string, currentUserId: string) {
    const rawConversations = await this.convRepo.find({
      where: {
        tenant_id: tenantId,
        or: [
          { user1_id: currentUserId },
          { user2_id: currentUserId },
          { is_group: true, member_ids: Contains(`"${currentUserId}"`) },
          { is_group: true, created_by_id: currentUserId },
        ],
      },
      relations: { user1: true, user2: true },
      order: { last_message_at: 'DESC', created_at: 'DESC' },
    });

    const missingMetaIds = rawConversations
      .filter((c) => c.last_message_text && (!c.last_message_sender_id || !c.last_message_type))
      .map((c) => c.id);

    const fallbackLastMsgMap = new Map<string, { sender_id: string; type: string }>();
    if (missingMetaIds.length > 0) {
      const recentMsgs = await this.msgRepo.find({
        where: { tenant_id: tenantId, conversation_id: In(missingMetaIds) },
        select: { conversation_id: true, sender_id: true, type: true },
        order: { created_at: 'DESC' },
      });
      for (const m of recentMsgs) {
        if (!fallbackLastMsgMap.has(m.conversation_id)) {
          fallbackLastMsgMap.set(m.conversation_id, { sender_id: m.sender_id, type: m.type });
        }
      }
    }

    return rawConversations.map((c) => {
      const fallback = fallbackLastMsgMap.get(c.id);
      const lastMessageSenderId = c.last_message_sender_id || fallback?.sender_id || null;
      const lastMessageType = c.last_message_type || fallback?.type || null;

      if (c.is_group) {
        const members = this.parseGroupMembers(c.member_ids, c.created_by_id);
        const unreadMap = this.parseGroupUnreadMap(c.group_unread_counts);

        return {
          id: c.id,
          isGroup: true,
          title: c.title || 'مجموعة عمل',
          memberIds: members,
          createdById: c.created_by_id,
          otherUser: null,
          lastMessageText: c.last_message_text,
          lastMessageSenderId,
          lastMessageType,
          lastMessageAt: c.last_message_at,
          unreadCount: Number(unreadMap[currentUserId]) || 0,
          createdAt: c.created_at,
          updatedAt: c.updated_at,
        };
      }

      const isUser1 = c.user1_id === currentUserId;
      const otherUser = isUser1 ? c.user2 : c.user1;
      const unreadCount = isUser1 ? c.user1_unread_count : c.user2_unread_count;

      return {
        id: c.id,
        isGroup: false,
        title: null,
        memberIds: [c.user1_id, c.user2_id].filter(Boolean),
        createdById: null,
        otherUser: otherUser
          ? {
              id: otherUser.id,
              name: otherUser.name,
              email: otherUser.email,
              role: otherUser.role,
              phone: otherUser.phone,
              isOnline: this.gateway.isUserOnline(otherUser.id) || isOnline(otherUser),
              lastSeenAt: otherUser.last_seen_at,
            }
          : null,
        lastMessageText: c.last_message_text,
        lastMessageSenderId,
        lastMessageType,
        lastMessageAt: c.last_message_at,
        unreadCount: Number(unreadCount) || 0,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      };
    });
  }

  /**
   * إنشاء مجموعة عمل داخلية جديدة بين عدة موظفين
   */
  async createGroup(tenantId: string, currentUserId: string, title: string, memberIds: string[]) {
    const cleanTitle = (title || 'مجموعة عمل جديدة').trim();
    const uniqueMembers = Array.from(new Set([currentUserId, ...(memberIds || [])]));
    const initialUnreadMap: Record<string, number> = {};
    for (const mId of uniqueMembers) {
      initialUnreadMap[mId] = mId === currentUserId ? 0 : 1;
    }

    const group = this.convRepo.create({
      tenant_id: tenantId,
      is_group: true,
      title: cleanTitle,
      created_by_id: currentUserId,
      member_ids: JSON.stringify(uniqueMembers),
      last_message_text: 'تم إنشاء المجموعة',
      last_message_sender_id: currentUserId,
      last_message_type: TeamMessageType.TEXT,
      last_message_at: new Date(),
      user1_unread_count: 0,
      user2_unread_count: 0,
      group_unread_counts: JSON.stringify(initialUnreadMap),
    });

    const saved = await this.convRepo.save(group);

    // Initial system message
    await this.msgRepo.save(
      this.msgRepo.create({
        tenant_id: tenantId,
        conversation_id: saved.id,
        sender_id: currentUserId,
        content: 'تم إنشاء المجموعة',
        type: TeamMessageType.TEXT,
      }),
    );

    const baseFormatted = {
      id: saved.id,
      isGroup: true,
      title: saved.title,
      memberIds: uniqueMembers,
      createdById: saved.created_by_id,
      otherUser: null,
      lastMessageText: saved.last_message_text,
      lastMessageSenderId: currentUserId,
      lastMessageType: TeamMessageType.TEXT,
      lastMessageAt: saved.last_message_at,
      unreadCount: 0,
      createdAt: saved.created_at,
      updatedAt: saved.updated_at,
    };

    // Broadcast to all group members
    for (const mId of uniqueMembers) {
      this.gateway.server.to(`user_${mId}`).emit('team_conversation_created', {
        ...baseFormatted,
        unreadCount: initialUnreadMap[mId] || 0,
      });
    }

    return baseFormatted;
  }

  /**
   * Start or get existing direct conversation between two users
   */
  async getOrCreateDirectConversation(tenantId: string, currentUserId: string, targetUserId: string) {
    if (currentUserId === targetUserId) {
      throw new ForbiddenException('لا يمكن بدء محادثة مع نفسك');
    }

    const targetUser = await this.userRepo.findOne({
      where: { id: targetUserId, tenant_id: tenantId },
    });
    if (!targetUser) {
      throw new NotFoundException('المستخدم المطلوب غير موجود');
    }

    let conv = await this.convRepo.findOne({
      where: {
        tenant_id: tenantId,
        or: [
          { user1_id: currentUserId, user2_id: targetUserId },
          { user1_id: targetUserId, user2_id: currentUserId },
        ],
      },
      relations: { user1: true, user2: true },
    });

    if (!conv) {
      const created = await this.convRepo.save(
        this.convRepo.create({ tenant_id: tenantId, user1_id: currentUserId, user2_id: targetUserId }),
      );

      conv = await this.convRepo.findOne({
        where: { id: created.id, tenant_id: tenantId },
        relations: { user1: true, user2: true },
      });
    }

    if (!conv) {
      throw new NotFoundException('تعذر إنشاء المحادثة');
    }

    const isUser1 = conv.user1_id === currentUserId;
    const otherUser = isUser1 ? conv.user2 : conv.user1;
    const unreadCount = isUser1 ? conv.user1_unread_count : conv.user2_unread_count;

    return {
      id: conv.id,
      isGroup: false,
      title: null,
      memberIds: [conv.user1_id, conv.user2_id].filter(Boolean),
      createdById: null,
      otherUser: otherUser
        ? {
            id: otherUser.id,
            name: otherUser.name,
            email: otherUser.email,
            role: otherUser.role,
            phone: otherUser.phone,
            isOnline: this.gateway.isUserOnline(otherUser.id) || isOnline(otherUser),
            lastSeenAt: otherUser.last_seen_at,
          }
        : null,
      lastMessageText: conv.last_message_text,
      lastMessageSenderId: conv.last_message_sender_id || null,
      lastMessageType: conv.last_message_type || null,
      lastMessageAt: conv.last_message_at,
      unreadCount: Number(unreadCount) || 0,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
    };
  }

  /**
   * Get messages for conversation
   */
  async getMessages(tenantId: string, currentUserId: string, conversationId: string, limit = 50) {
    const conv = await this.convRepo.findOne({
      where: { id: conversationId, tenant_id: tenantId },
    });
    if (!conv) {
      throw new NotFoundException('المحادثة غير موجودة');
    }

    if (!conv.is_group) {
      if (conv.user1_id !== currentUserId && conv.user2_id !== currentUserId) {
        throw new ForbiddenException('غير مصرح لك بالاطلاع على هذه المحادثة');
      }
    } else {
      let members: string[] = [];
      try {
        members = conv.member_ids ? JSON.parse(conv.member_ids) : [];
      } catch {}
      if (!members.includes(currentUserId) && conv.created_by_id !== currentUserId) {
        throw new ForbiddenException('غير مصرح لك بالاطلاع على هذه المجموعة');
      }
    }

    const messages = await this.msgRepo.find({
      where: { conversation_id: conversationId, tenant_id: tenantId },
      relations: { sender: true },
      order: { created_at: 'ASC' },
      take: limit,
    });

    return messages.map((m) => ({
      id: m.id,
      conversationId: m.conversation_id,
      senderId: m.sender_id,
      senderName: m.sender?.name,
      content: m.content,
      type: m.type,
      attachmentUrl: m.attachment_url,
      attachmentName: m.attachment_name,
      attachmentSize: m.attachment_size,
      attachmentMime: m.attachment_mime,
      isRead: m.is_read,
      readAt: m.read_at,
      createdAt: m.created_at,
    }));
  }

  /**
   * Send a new message
   */
  async sendMessage(tenantId: string, currentUserId: string, dto: SendTeamMessageDto) {
    const conv = await this.convRepo.findOne({
      where: { id: dto.conversation_id, tenant_id: tenantId },
    });
    if (!conv) {
      throw new NotFoundException('المحادثة غير موجودة');
    }

    let isMember = false;
    let groupMembers: string[] = [];
    if (!conv.is_group) {
      isMember = conv.user1_id === currentUserId || conv.user2_id === currentUserId;
    } else {
      try {
        groupMembers = conv.member_ids ? JSON.parse(conv.member_ids) : [];
      } catch {}
      isMember = groupMembers.includes(currentUserId) || conv.created_by_id === currentUserId;
    }

    if (!isMember) {
      throw new ForbiddenException('غير مصرح لك بالإرسال في هذه المحادثة');
    }

    const type = dto.type || TeamMessageType.TEXT;
    const message = await this.msgRepo.save(
      this.msgRepo.create({
        tenant_id: tenantId,
        conversation_id: conv.id,
        sender_id: currentUserId,
        content: dto.content || '',
        type,
        attachment_url: dto.attachment_url || null,
        attachment_name: dto.attachment_name || null,
        attachment_size: dto.attachment_size || null,
        attachment_mime: dto.attachment_mime || null,
      }),
    );

    const populatedMsg = await this.msgRepo.findOne({
      where: { id: message.id, tenant_id: tenantId },
      relations: { sender: true },
    });

    if (!populatedMsg) {
      throw new NotFoundException('تعذر إيجاد الرسالة المحفوظة');
    }

    // Determine target user and update unread count + snippet
    const isUser1 = conv.user1_id === currentUserId;
    const targetUserId = isUser1 ? conv.user2_id : conv.user1_id;

    let preview = dto.content || '';
    if (!preview) {
      if (type === TeamMessageType.IMAGE) preview = 'صورة';
      else if (type === TeamMessageType.AUDIO) preview = 'رسالة صوتية';
      else if (type === TeamMessageType.FILE) preview = `${dto.attachment_name || 'ملف مرفق'}`;
    }

    conv.last_message_text = preview;
    conv.last_message_sender_id = currentUserId;
    conv.last_message_type = type;
    conv.last_message_at = new Date();

    const allGroupMembers = conv.is_group
      ? this.parseGroupMembers(conv.member_ids, conv.created_by_id)
      : [];

    if (conv.is_group) {
      const unreadMap = this.parseGroupUnreadMap(conv.group_unread_counts);
      for (const mId of allGroupMembers) {
        unreadMap[mId] = mId === currentUserId ? 0 : (unreadMap[mId] || 0) + 1;
      }
      conv.group_unread_counts = JSON.stringify(unreadMap);
    } else {
      if (isUser1) {
        conv.user2_unread_count = (conv.user2_unread_count || 0) + 1;
      } else {
        conv.user1_unread_count = (conv.user1_unread_count || 0) + 1;
      }
    }

    await this.convRepo.save(conv);

    const formatted = {
      id: populatedMsg.id,
      conversationId: populatedMsg.conversation_id,
      conversation_id: populatedMsg.conversation_id,
      senderId: populatedMsg.sender_id,
      sender_id: populatedMsg.sender_id,
      senderName: populatedMsg.sender?.name,
      content: populatedMsg.content,
      type: populatedMsg.type,
      attachmentUrl: populatedMsg.attachment_url,
      attachment_url: populatedMsg.attachment_url,
      attachmentName: populatedMsg.attachment_name,
      attachment_name: populatedMsg.attachment_name,
      attachmentSize: populatedMsg.attachment_size,
      attachment_size: populatedMsg.attachment_size,
      attachmentMime: populatedMsg.attachment_mime,
      attachment_mime: populatedMsg.attachment_mime,
      isRead: populatedMsg.is_read,
      readAt: populatedMsg.read_at,
      createdAt: populatedMsg.created_at,
    };

    // Emit live WebSocket events
    if (conv.is_group) {
      this.gateway.server.to(`conv_${conv.id}`).emit('new_team_message', formatted);
      for (const mId of allGroupMembers) {
        if (mId !== currentUserId) {
          this.gateway.server.to(`user_${mId}`).emit('incoming_team_message', {
            conversationId: conv.id,
            message: formatted,
          });
        }
      }
    } else {
      this.gateway.emitNewTeamMessage(tenantId, conv.id, formatted, targetUserId);
    }

    return formatted;
  }

  /**
   * Mark all unread messages in conversation as read
   */
  async markAsRead(tenantId: string, currentUserId: string, conversationId: string) {
    const conv = await this.convRepo.findOne({
      where: { id: conversationId, tenant_id: tenantId },
    });
    if (!conv) {
      throw new NotFoundException('المحادثة غير موجودة');
    }

    if (conv.is_group) {
      const unreadMap = this.parseGroupUnreadMap(conv.group_unread_counts);
      if ((unreadMap[currentUserId] || 0) !== 0) {
        unreadMap[currentUserId] = 0;
        conv.group_unread_counts = JSON.stringify(unreadMap);
        await this.convRepo.save(conv);
      }
    } else {
      const isUser1 = conv.user1_id === currentUserId;
      if (isUser1) {
        conv.user1_unread_count = 0;
      } else {
        conv.user2_unread_count = 0;
      }
      await this.convRepo.save(conv);

      // Update unread messages in 1-on-1 conversations
      await this.msgRepo.update(
        {
          tenant_id: tenantId,
          conversation_id: conversationId,
          sender_id: Not(currentUserId),
          is_read: false,
        },
        { is_read: true, read_at: new Date() },
      );
    }

    this.gateway.emitMessagesRead(conversationId, currentUserId);

    return { success: true };
  }

  /** The file of a message, for members of its conversation. For others it does not exist. */
  async findAttachment(tenantId: string, currentUserId: string, messageId: string) {
    const message = await this.msgRepo.findOne({
      where: { id: messageId, tenant_id: tenantId },
    });
    const conversation =
      message?.attachment_url &&
      (await this.convRepo.findOne({ where: { id: message.conversation_id, tenant_id: tenantId } }));
    if (!message?.attachment_url || !conversation || !conversationMemberIds(conversation).includes(currentUserId)) {
      throw new NotFoundException('المرفق غير موجود في الرسالة');
    }
    const filename = path.basename(message.attachment_url);
    return { message, filename, file: `team-chat/${filename}` };
  }

  /**
   * Save an attachment from chat directly to UserFile in File Manager
   */
  async saveAttachmentToFileManager(tenantId: string, currentUserId: string, messageId: string) {
    const { message, filename, file: source } = await this.findAttachment(tenantId, currentUserId, messageId);

    const ext = path.extname(message.attachment_name || '').toLowerCase();
    const isExcel = ['.xlsx', '.xls', '.csv'].includes(ext);

    // Copy physical file from team-chat/ to files/
    const targetStoredName = `${Date.now()}-${filename}`;
    const storageRelPath = `files/${targetStoredName}`;

    const bytes = await fileStore().read(source);
    if (!bytes) throw new NotFoundException('الملف المرفق غير موجود');
    await fileStore().write(storageRelPath, bytes);

    const userFile = this.fileRepo.create({
      tenant_id: tenantId,
      owner_id: currentUserId,
      uploaded_by_id: currentUserId,
      original_name: message.attachment_name || filename,
      display_name: message.attachment_name || filename,
      stored_name: targetStoredName,
      mime_type: message.attachment_mime || 'application/octet-stream',
      extension: ext.replace('.', ''),
      size_bytes: Number(message.attachment_size) || 0,
      is_excel: isExcel,
      storage_rel_path: storageRelPath,
    });

    const savedFile = await this.fileRepo.save(userFile);
    return {
      success: true,
      fileId: savedFile.id,
      displayName: savedFile.display_name,
      message: 'تم حفظ المرفق بنجاح في مدير ملفاتك',
    };
  }

  /**
   * Get all team members for starting conversations
   */
  async getTeamMembers(tenantId: string, currentUserId: string) {
    const users = await this.userRepo.find({
      where: { tenant_id: tenantId, is_active: true },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        last_seen_at: true,
      },
      order: { name: 'ASC' },
    });

    return users
      .filter((u) => u.id !== currentUserId)
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        phone: u.phone,
        isOnline: this.gateway.isUserOnline(u.id) || isOnline(u),
        lastSeenAt: u.last_seen_at,
      }));
  }
}
