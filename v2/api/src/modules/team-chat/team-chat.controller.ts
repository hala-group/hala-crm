import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { TeamChatService } from './team-chat.service';
import { CreateDirectConversationDto } from './dto/create-direct-conversation.dto';
import { SendTeamMessageDto } from './dto/send-team-message.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';
import { sanitizeUploadedFileName } from '../../common/utils/file-name.util';
import { fileStore, sendStored } from '../../common/storage';

@ApiTags('team-chat')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('team-chat')
export class TeamChatController {
  constructor(private readonly chatService: TeamChatService) {}

  @Get('conversations')
  @ApiOperation({ summary: 'List all direct conversations for current user' })
  async getConversations(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
  ) {
    return this.chatService.getConversations(tenantId, user.id);
  }

  @Post('conversations/direct')
  @ApiOperation({ summary: 'Open or create 1:1 direct conversation with another user' })
  async getOrCreateDirectConversation(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() dto: CreateDirectConversationDto,
  ) {
    return this.chatService.getOrCreateDirectConversation(tenantId, user.id, dto.target_user_id);
  }

  @Post('groups')
  @ApiOperation({ summary: 'Create a new team group chat' })
  async createGroup(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() dto: { title: string; member_ids: string[] },
  ) {
    if (!dto?.title?.trim()) {
      throw new BadRequestException('اسم المجموعة مطلوب');
    }
    return this.chatService.createGroup(tenantId, user.id, dto.title, dto.member_ids);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Get messages for a conversation' })
  async getMessages(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') conversationId: string,
    @Query('limit') limit?: number,
  ) {
    return this.chatService.getMessages(tenantId, user.id, conversationId, limit ? Number(limit) : 50);
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: 'Send message to conversation' })
  async sendMessage(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') conversationId: string,
    @Body() dto: SendTeamMessageDto,
  ) {
    dto.conversation_id = conversationId;
    return this.chatService.sendMessage(tenantId, user.id, dto);
  }

  @Post('conversations/:id/read')
  @ApiOperation({ summary: 'Mark conversation messages as read' })
  async markAsRead(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') conversationId: string,
  ) {
    return this.chatService.markAsRead(tenantId, user.id, conversationId);
  }

  @Post('messages/:id/save-to-files')
  @ApiOperation({ summary: 'Save chat attachment into User File Manager' })
  async saveToFileManager(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') messageId: string,
  ) {
    return this.chatService.saveAttachmentToFileManager(tenantId, user.id, messageId);
  }

  @Get('members')
  @ApiOperation({ summary: 'List team members for starting new direct chat' })
  async getTeamMembers(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
  ) {
    return this.chatService.getTeamMembers(tenantId, user.id);
  }

  @Post('upload-attachment')
  @ApiOperation({ summary: 'Upload file, image, or audio note for team chat' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
    }),
  )
  async uploadAttachment(@UploadedFile() file: any) {
    if (!file || !file.buffer) {
      throw new BadRequestException('لم يتم استلام أي ملف للرفع');
    }

    const origName = sanitizeUploadedFileName(file.originalname);
    const ext = path.extname(origName) || path.extname(file.originalname) || '';
    const safeName = `tc_${Date.now()}_${uuidv4()}${ext}`;

    await fileStore().write(`team-chat/${safeName}`, file.buffer);

    // Determine type
    const mime = file.mimetype || 'application/octet-stream';
    let type = 'file';
    if (mime.startsWith('image/')) {
      type = 'image';
    } else if (mime.startsWith('audio/')) {
      type = 'audio';
    }

    return {
      url: safeName,
      name: origName || safeName,
      size: file.size || file.buffer.length,
      mime: mime,
      type: type,
    };
  }

  @Get('messages/:id/attachment')
  @ApiOperation({ summary: 'File of a message, for members of its conversation only' })
  async getAttachment(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id') messageId: string,
    @Res() res: Response,
  ) {
    const { file } = await this.chatService.findAttachment(tenantId, user.id, messageId);
    await sendStored(res, file, { 'Cache-Control': 'private, max-age=86400' }, 'الملف المرفق غير موجود');
  }
}
