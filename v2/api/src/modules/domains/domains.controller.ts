import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { IsObjectIdPipe } from '@nestjs/mongoose';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { sendStored } from '../../common/storage';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Public } from '../auth/decorators/public.decorator';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { DomainsService } from './domains.service';
import {
  CreateDomainDto, CreateServiceDto, DomainInvoiceDto, MemberAccessDto, SetUserDomainsDto, UpdateDomainDto, UpdateServiceDto,
} from './dto/domain.dto';

@ApiTags('Domains')
@ApiBearerAuth()
@UseGuards(RolesGuard)
@Controller('domains')
export class DomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Get()
  @ApiOperation({ summary: 'المجالات المتاحة للمستخدم الحالي مع خدماتها' })
  findAll(@TenantId() tenantId: string) {
    return this.domains.findAll(tenantId);
  }

  // Images are shown by <img>, which cannot send a token. Their names cannot be guessed.
  @Public()
  @Get('images/:name')
  @ApiOperation({ summary: 'صورة مجال' })
  image(@Param('name') name: string, @Res() res: Response) {
    const headers = { 'Cache-Control': 'public, max-age=31536000, immutable' };
    return sendStored(res, this.domains.imageFile(name), headers, 'الصورة غير موجودة');
  }

  @Get('users/:userId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'مجالات مستخدم وأرقامه (للأدمن)' })
  domainsOfUser(@TenantId() tenantId: string, @Param('userId', IsObjectIdPipe) userId: string) {
    return this.domains.domainsOfUser(tenantId, userId);
  }

  @Put('users/:userId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'تحديد كل مجالات مستخدم وأرقامه (للأدمن)' })
  setUserDomains(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('userId', IsObjectIdPipe) userId: string,
    @Body() dto: SetUserDomainsDto,
  ) {
    return this.domains.setUserDomains(tenantId, userId, dto.domains, user.id);
  }

  @Get(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'مجال مع خدماته وأرقامه وأعضائه (للأدمن)' })
  findOne(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string) {
    return this.domains.findDetails(tenantId, id);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'إضافة مجال (للأدمن)' })
  create(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: CreateDomainDto) {
    return this.domains.create(tenantId, dto, user.id);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'تعديل مجال أو إيقافه (للأدمن)' })
  update(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: UpdateDomainDto,
  ) {
    return this.domains.update(tenantId, id, dto, user.id);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'حذف مجال غير مستخدم (للأدمن)' })
  remove(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.domains.remove(tenantId, id, user.id);
  }

  @Post(':id/image')
  @Roles(UserRole.ADMIN)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'رفع صورة المجال (للأدمن)' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async setImage(
    @TenantId() tenantId: string,
    @Param('id', IsObjectIdPipe) id: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file?.buffer) throw new BadRequestException('لم يتم استلام الصورة');
    return this.domains.setImage(tenantId, id, file.buffer);
  }

  @Put(':id/invoice')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'بيانات فاتورة المجال وصندوق البريد الذي تخرج منه (للأدمن)' })
  setInvoice(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: DomainInvoiceDto,
  ) {
    return this.domains.setInvoice(tenantId, id, dto, user.id);
  }

  @Post(':id/invoice-logo')
  @Roles(UserRole.ADMIN)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'رفع شعار فاتورة المجال (للأدمن)' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async setInvoiceLogo(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file?.buffer) throw new BadRequestException('لم يتم استلام الشعار');
    return this.domains.setInvoiceLogo(tenantId, id, file.buffer, user.id);
  }

  @Delete(':id/invoice-logo')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'الرجوع إلى شعار الشركة في فاتورة المجال (للأدمن)' })
  removeInvoiceLogo(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.domains.setInvoiceLogo(tenantId, id, null, user.id);
  }

  @Post(':id/services')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'إضافة خدمة إلى مجال (للأدمن)' })
  addService(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Body() dto: CreateServiceDto,
  ) {
    return this.domains.addService(tenantId, id, dto, user.id);
  }

  @Patch(':id/services/:serviceId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'تعديل خدمة أو إيقافها (للأدمن)' })
  updateService(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Param('serviceId', IsObjectIdPipe) serviceId: string,
    @Body() dto: UpdateServiceDto,
  ) {
    return this.domains.updateService(tenantId, id, serviceId, dto, user.id);
  }

  @Delete(':id/services/:serviceId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'حذف خدمة غير مستخدمة (للأدمن)' })
  removeService(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Param('serviceId', IsObjectIdPipe) serviceId: string,
  ) {
    return this.domains.removeService(tenantId, id, serviceId, user.id);
  }

  @Put(':id/members/:userId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'إضافة مستخدم إلى مجال أو تعديل أرقامه (للأدمن)' })
  setMember(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Param('userId', IsObjectIdPipe) userId: string,
    @Body() dto: MemberAccessDto,
  ) {
    return this.domains.setMember(tenantId, id, userId, dto, user.id);
  }

  @Delete(':id/members/:userId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'إزالة مستخدم من مجال (للأدمن)' })
  removeMember(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id', IsObjectIdPipe) id: string,
    @Param('userId', IsObjectIdPipe) userId: string,
  ) {
    return this.domains.removeMember(tenantId, id, userId, user.id);
  }
}
