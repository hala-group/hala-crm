import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { CreateWhatsappAccountDto, UpdateWhatsappAccountDto } from './dto/whatsapp-account.dto';
import { WhatsappService } from './whatsapp.service';

@ApiTags('WhatsApp')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('whatsapp/accounts')
export class WhatsappController {
  constructor(private readonly whatsapp: WhatsappService) {}

  @Get()
  @ApiOperation({ summary: 'أرقام واتساب المتاحة للمستخدم وحالة اتصالها' })
  async getAccounts(@TenantId() tenantId: string) {
    const data = await this.whatsapp.getAccounts(tenantId);
    return { data, total: data.length, engine_running: await this.whatsapp.isEngineRunning() };
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'إضافة رقم واتساب، ثم يُربط بمسح الرمز' })
  createAccount(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: CreateWhatsappAccountDto) {
    return this.whatsapp.createAccount(tenantId, dto, user.id);
  }

  @Put(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'تعديل اسم الرقم أو مجاله أو إيقافه أو جعله الافتراضي' })
  updateAccount(
    @TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: UpdateWhatsappAccountDto,
  ) {
    return this.whatsapp.updateAccount(tenantId, id, dto, user.id);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'حذف رقم مفصول ليس له محادثات' })
  async deleteAccount(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.whatsapp.deleteAccount(tenantId, id, user.id);
    return { success: true, message: 'تم حذف الرقم بنجاح' };
  }

  @Get(':id/link')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'حالة ربط الرقم بالهاتف والرمز المطلوب مسحه' })
  getLink(@TenantId() tenantId: string, @Param('id') id: string) {
    return this.whatsapp.getLink(tenantId, id);
  }

  @Post(':id/link')
  @HttpCode(200)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'طلب رمز QR لربط الرقم بهاتف' })
  async link(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.whatsapp.link(tenantId, id, user.id);
    return this.whatsapp.getLink(tenantId, id);
  }

  @Delete(':id/link')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'فصل الرقم عن الهاتف، أو إلغاء طلب الربط' })
  async unlink(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string) {
    await this.whatsapp.unlink(tenantId, id, user.id);
    return this.whatsapp.getLink(tenantId, id);
  }
}
