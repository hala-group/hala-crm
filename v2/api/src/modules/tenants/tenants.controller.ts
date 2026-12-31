import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { sendStored } from '../../common/storage';
import { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantsService } from './tenants.service';

@ApiTags('Tenants')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get('settings')
  @ApiOperation({ summary: 'Get settings for the current tenant' })
  getSettings(@TenantId() tenantId: string) {
    return this.tenantsService.findOne(tenantId);
  }

  @Roles(UserRole.ADMIN)
  @Patch('settings')
  @ApiOperation({ summary: 'Update settings and invoice data for the current tenant' })
  updateSettings(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() updateTenantDto: UpdateTenantDto) {
    return this.tenantsService.update(tenantId, updateTenantDto, user.id);
  }

  @Post('logo')
  @Roles(UserRole.ADMIN)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'رفع شعار الفاتورة (للأدمن)' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  async setLogo(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @UploadedFile() file?: { buffer: Buffer }) {
    if (!file?.buffer) throw new BadRequestException('لم يتم استلام الشعار');
    return this.tenantsService.setLogo(tenantId, file.buffer, user.id);
  }

  @Delete('logo')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'الرجوع إلى شعار Hala في الفاتورة (للأدمن)' })
  removeLogo(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.tenantsService.removeLogo(tenantId, user.id);
  }

  // Images are shown by <img>, which cannot send a token. Their names cannot be guessed.
  @Public()
  @Get('logos/:name')
  @ApiOperation({ summary: 'صورة شعار' })
  logo(@Param('name') name: string, @Res() res: Response) {
    const headers = { 'Cache-Control': 'public, max-age=31536000, immutable' };
    return sendStored(res, this.tenantsService.logoFile(name), headers, 'الشعار غير موجود');
  }
}
