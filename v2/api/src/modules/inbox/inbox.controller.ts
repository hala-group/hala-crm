import { IsObjectIdPipe } from '@nestjs/mongoose';
import {
  BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import type {} from 'multer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { sendStored } from '../../common/storage';
import { MAX_MEDIA_BYTES } from '../../common/utils/media.util';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { AssignmentService } from './assignment.service';
import { ConversationMoveService } from './conversation-move.service';
import { AssignConversationDto, AssigneeChoicesDto } from './dto/assign-conversation.dto';
import { MoveConversationsDto, MovedConversationsDto } from './dto/move-conversations.dto';
import { SendFileDto, SendMessageDto, StartConversationDto } from './dto/send-message.dto';
import { InboxService } from './inbox.service';
import { LabelDto, LabelsService } from './labels.service';

@ApiTags('Inbox & WhatsApp')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('inbox')
export class InboxController {
  constructor(
    private readonly inboxService: InboxService,
    private readonly labels: LabelsService,
    private readonly assignment: AssignmentService,
    private readonly conversationMove: ConversationMoveService,
  ) {}

  @Get('conversations')
  @ApiOperation({ summary: 'استرجاع جميع المحادثات للـ Tenant مع إمكانية التصفية بالقناة ورقم الواتساب' })
  async findAllConversations(
    @TenantId() tenantId: string,
    @Query('channel_type') channel_type?: string,
    @Query('whatsapp_account_id') whatsapp_account_id?: string,
  ) {
    const conversations = await this.inboxService.findAllConversations(tenantId, { channel_type, whatsapp_account_id });
    return { data: conversations, total: conversations.length };
  }

  @Get('labels')
  @ApiOperation({ summary: 'تصنيفات واتساب الموجودة على هواتف الأرقام، ومحادثات كل تصنيف' })
  @ApiOkResponse({ type: [LabelDto] })
  findLabels(@TenantId() tenantId: string): Promise<LabelDto[]> {
    return this.labels.findAll(tenantId);
  }

  @Post('conversations')
  @ApiOperation({ summary: 'بدء محادثة جديدة مع رقم هاتف وإرسال الرسالة الأولى' })
  async startConversation(@TenantId() tenantId: string, @Body() dto: StartConversationDto, @CurrentUser() user: SessionUser) {
    return this.inboxService.startConversation(tenantId, dto, user.userId);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'استرجاع الرسائل الخاصة بمحادثة معينة' })
  async findConversationMessages(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string) {
    const messages = await this.inboxService.findConversationMessages(tenantId, id);
    return { data: messages, total: messages.length };
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: 'إرسال رسالة نصية في محادثة' })
  async sendMessage(
    @TenantId() tenantId: string,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.inboxService.sendMessage(tenantId, id, dto, user.userId);
  }

  @Post('conversations/:id/files')
  @ApiOperation({ summary: 'إرسال صورة أو تسجيل صوتي أو فيديو أو مستند في محادثة' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_MEDIA_BYTES, files: 1 } }))
  async sendFile(
    @TenantId() tenantId: string,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: SendFileDto,
    @CurrentUser() user: SessionUser,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file?.size) throw new BadRequestException('لم يتم تزويد أي ملف للإرسال');
    return this.inboxService.sendFile(tenantId, id, file, dto, user.userId);
  }

  @Post('conversations/:id/read')
  @ApiOperation({ summary: 'تعيين المحادثة كمقروءة وتصفير عداد الرسائل غير المقروءة' })
  async markAsRead(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string) {
    return this.inboxService.markConversationAsRead(tenantId, id);
  }

  @Get('conversations/:id/assignees')
  @ApiOperation({ summary: 'الموظفون الذين يمكن للمستخدم تعيينهم مسؤولين عن المحادثة' })
  @ApiOkResponse({ type: AssigneeChoicesDto })
  findAssignees(
    @TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @CurrentUser() user: SessionUser,
  ): Promise<AssigneeChoicesDto> {
    return this.assignment.choices(tenantId, id, user);
  }

  @Post('conversations/:id/assign')
  @ApiOperation({ summary: 'تعيين الموظف المسؤول عن المحادثة أو إلغاء تعيينه' })
  assign(
    @TenantId() tenantId: string,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: AssignConversationDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.assignment.assign(tenantId, id, dto.user_id, user);
  }

  @Post('accounts/:id/move-conversations')
  @HttpCode(200)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'نقل المحادثات السابقة لرقم نُقل إلى مجال آخر إلى مجاله الحالي' })
  @ApiOkResponse({ type: MovedConversationsDto })
  moveConversations(
    @TenantId() tenantId: string,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: MoveConversationsDto,
    @CurrentUser() user: SessionUser,
  ): Promise<MovedConversationsDto> {
    return this.conversationMove.move(tenantId, id, user.userId, dto.from_domain_id);
  }

  @Get('messages/:id/media')
  @ApiOperation({ summary: 'ملف رسالة، لمن يستطيع فتح محادثتها فقط' })
  async getMedia(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Res() res: Response) {
    const { file, mime } = await this.inboxService.findMedia(tenantId, id);
    const headers = { 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400' };
    await sendStored(res, file, headers, 'الملف المطلوب غير موجود');
  }
}
