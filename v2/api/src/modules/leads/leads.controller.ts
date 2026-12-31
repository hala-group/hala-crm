import { IsObjectIdPipe } from '@nestjs/mongoose';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Res,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiConsumes,
} from '@nestjs/swagger';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { LeadsService } from './leads.service';
import { LeadContactsService } from './lead-contacts.service';
import { LeadFromConversationDto, RecordContactDto } from './dto/lead-contact.dto';
import type { SessionUser } from '../session/session.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { ChangeLeadStageDto } from './dto/change-stage.dto';
import { CreateLeadNoteDto } from './dto/create-lead-note.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import { LeadSearchDto } from './dto/lead-search.dto';
import { LeadResponseDto, LeadNoteResponseDto } from './dto/lead-response.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Leads')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leadsService: LeadsService,
    private readonly contacts: LeadContactsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'إنشاء صفقة محتملة جديدة' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'تم إنشاء الصفقة بنجاح',
    type: LeadResponseDto,
  })
  async create(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() createLeadDto: CreateLeadDto,
  ) {
    const lead = await this.leadsService.create(
      tenantId,
      createLeadDto,
      user,
    );
    return {
      data: lead,
      message: 'تم إنشاء العميل المحتمل بنجاح',
    };
  }

  @Get()
  @ApiOperation({ summary: 'استرجاع قائمة الصفقات (فلترة الكانبان والترقيم)' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'قائمة الصفقات المحتملة مع بيانات الترقيم',
  })
  async findAll(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Query() query: LeadQueryDto,
  ) {
    return this.leadsService.findAll(tenantId, query, user);
  }

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'بحث آمن في الصفقات عبر POST body (لحماية بيانات الاتصال)',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'نتائج البحث في الصفقات',
    type: [LeadResponseDto],
  })
  async search(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() searchDto: LeadSearchDto,
  ) {
    const results = await this.leadsService.search(tenantId, searchDto, user);
    return {
      data: results,
      total: results.length,
    };
  }

  @Get('bulk-import-template')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'تحميل نموذج إكسيل القياسي لاستيراد العملاء المحتملين' })
  async downloadBulkImportTemplate(@TenantId() tenantId: string, @Res() res: Response) {
    const buffer = await this.leadsService.generateLeadsExcelTemplate(tenantId);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename=hala-leads-template.xlsx');
    return res.send(buffer);
  }

  @Post('bulk-import')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'استيراد العملاء المحتملين دفعة واحدة من ملف إكسيل' })
  async bulkImport(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @UploadedFile() file: any,
    @Body() body: any,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('يرجى إرفاق ملف إكسيل صالح للاستيراد');
    }
    return this.leadsService.bulkImportLeads(tenantId, user, file.buffer, body);
  }

  @Post('from-conversation')
  @ApiOperation({ summary: 'إنشاء عميل محتمل من محادثة واتساب، أو ربطها بعميله المحتمل المفتوح' })
  @ApiResponse({ status: HttpStatus.CREATED, type: LeadResponseDto })
  async createFromConversation(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Body() dto: LeadFromConversationDto,
  ) {
    const { lead, isNew } = await this.contacts.fromConversation(tenantId, dto, user);
    return {
      data: lead,
      is_new: isNew,
      message: isNew ? 'تم إنشاء العميل المحتمل بنجاح' : 'لهذا العميل عميل محتمل مفتوح؛ رُبطت المحادثة به وأُضيف إليه ما كتبته',
    };
  }

  @Post(':id/contacts')
  @ApiOperation({ summary: 'تسجيل نتيجة التواصل مع الخدمات وموعد المتابعة في خطوة واحدة' })
  @ApiResponse({ status: HttpStatus.CREATED, type: LeadResponseDto })
  async recordContact(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: RecordContactDto,
  ) {
    return { data: await this.contacts.record(tenantId, id, dto, user), message: 'تم تسجيل نتيجة التواصل بنجاح' };
  }

  @Delete(':id/services/:serviceId')
  @ApiOperation({ summary: 'إزالة خدمة أضيفت إلى العميل المحتمل بالخطأ' })
  @ApiResponse({ status: HttpStatus.OK, type: LeadResponseDto })
  async removeService(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Param('serviceId', IsObjectIdPipe) serviceId: string,
  ) {
    return { data: await this.contacts.removeService(tenantId, id, serviceId, user), message: 'تمت إزالة الخدمة' };
  }

  @Get(':id')
  @ApiOperation({ summary: 'استرجاع تفاصيل صفقة مع الـ Timeline الكامل والملاحظات' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'تفاصيل الصفقة مع الملاحظات',
    type: LeadResponseDto,
  })
  async findOne(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
  ) {
    const lead = await this.leadsService.findOne(tenantId, id, user);
    return {
      data: lead,
    };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'تحديث بيانات صفقة' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'تم تحديث بيانات الصفقة بنجاح',
    type: LeadResponseDto,
  })
  async update(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() updateLeadDto: UpdateLeadDto,
  ) {
    const lead = await this.leadsService.update(tenantId, id, updateLeadDto, user);
    return {
      data: lead,
      message: 'تم تحديث بيانات الصفقة بنجاح',
    };
  }

  @Patch(':id/stage')
  @ApiOperation({ summary: 'نقل مرحلة الكانبان (Kanban Drag & Drop) مع تسجيل ملاحظة تلقائية' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'تم تغيير مرحلة الصفقة بنجاح',
    type: LeadResponseDto,
  })
  async changeStage(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() changeStageDto: ChangeLeadStageDto,
  ) {
    const lead = await this.leadsService.changeStage(
      tenantId,
      id,
      changeStageDto,
      user,
    );
    return {
      data: lead,
      message: 'تم نقل المرحلة بنجاح',
    };
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'إضافة ملاحظة جديدة للخط الزمني (Timeline)' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'تمت إضافة الملاحظة بنجاح',
    type: LeadNoteResponseDto,
  })
  async addNote(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() noteDto: CreateLeadNoteDto,
  ) {
    const note = await this.leadsService.addNote(
      tenantId,
      id,
      noteDto,
      user,
    );
    return {
      data: note,
      message: 'تمت إضافة الملاحظة بنجاح',
    };
  }

  @Get(':id/notes')
  @ApiOperation({ summary: 'استرجاع سجل الملاحظات والأنشطة (Timeline Notes) لصفقة' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'قائمة ملاحظات الصفقة',
    type: [LeadNoteResponseDto],
  })
  async getNotes(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
  ) {
    const notes = await this.leadsService.getNotes(tenantId, id, user);
    return {
      data: notes,
      total: notes.length,
    };
  }

  @Delete(':id')
  @ApiOperation({ summary: 'حذف صفقة' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'تم حذف الصفقة بنجاح',
  })
  async remove(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
  ) {
    await this.leadsService.remove(tenantId, id, user);
    return {
      message: 'تم حذف الصفقة بنجاح',
    };
  }

  @Post(':id/snooze-reminder')
  @ApiOperation({ summary: 'تأجيل موعد تذكير العميل المحتمل' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'تم تأجيل موعد التذكير بنجاح',
    type: LeadResponseDto,
  })
  async snoozeReminder(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
    @Body('minutes') minutes: number = 30,
  ) {
    const lead = await this.leadsService.snoozeReminder(
      tenantId,
      id,
      Number(minutes) || 30,
      user,
    );
    return {
      data: lead,
      message: `تم تأجيل موعد التذكير لمدة ${minutes} دقيقة بنجاح`,
    };
  }

  @Post(':id/complete-reminder')
  @ApiOperation({ summary: 'إتمام المتابعة وإلغاء تنبيه التذكير' })
  @ApiParam({ name: 'id', description: 'UUID الخاص بالصفقة' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'تم تسجيل إتمام المتابعة بنجاح',
    type: LeadResponseDto,
  })
  async completeReminder(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Param('id', IsObjectIdPipe) id: string,
  ) {
    const lead = await this.leadsService.completeReminder(
      tenantId,
      id,
      user,
    );
    return {
      data: lead,
      message: 'تم تسجيل إتمام المتابعة وإلغاء التنبيه بنجاح',
    };
  }
}
