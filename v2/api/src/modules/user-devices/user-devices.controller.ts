import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { UserDevicesService } from './user-devices.service';
import { ApproveDeviceDto } from './dto/approve-device.dto';
import { QueryUserDevicesDto } from './dto/query-user-devices.dto';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

class RenameDeviceDto {
  @IsString()
  @IsNotEmpty({ message: 'اسم الجهاز مطلوب' })
  @MaxLength(255)
  device_name: string;
}

@ApiTags('User Devices')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('user-devices')
export class UserDevicesController {
  constructor(private readonly userDevicesService: UserDevicesService) {}

  @Get('pending')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'عرض طلبات اعتماد الأجهزة المعلقة (للأدمن فقط)' })
  async getPending(@Request() req: any) {
    return this.userDevicesService.getPendingDevices(req.user.tenantId);
  }

  @Get()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'استعراض كافة الأجهزة مع الفلترة (للأدمن فقط)' })
  async findAll(@Request() req: any, @Query() query: QueryUserDevicesDto) {
    return this.userDevicesService.findAll(req.user.tenantId, query);
  }

  @Patch(':id/approve')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'قبول واعتماد الجهاز مع تحديد هل هو جهاز شركة' })
  async approve(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: ApproveDeviceDto,
  ) {
    return this.userDevicesService.approve(req.user.tenantId, id, req.user, dto);
  }

  @Patch(':id/reject')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'رفض طلب اعتماد الجهاز' })
  async reject(@Request() req: any, @Param('id') id: string) {
    return this.userDevicesService.reject(req.user.tenantId, id, req.user);
  }

  @Patch(':id/revoke')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'إلغاء اعتماد جهاز مصرح به سابقاً' })
  async revoke(@Request() req: any, @Param('id') id: string) {
    return this.userDevicesService.revoke(req.user.tenantId, id, req.user);
  }

  @Patch(':id/toggle-company-device')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'تبديل تصنيف الجهاز كجهاز شركة أو شخصي' })
  async toggleCompanyDevice(
    @Request() req: any,
    @Param('id') id: string,
    @Body('is_company_device') isCompany?: boolean,
  ) {
    return this.userDevicesService.toggleCompanyDevice(
      req.user.tenantId,
      id,
      isCompany,
      req.user,
    );
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'تعديل اسم الجهاز المعتمد (للأدمن فقط)' })
  async renameDevice(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: RenameDeviceDto,
  ) {
    return this.userDevicesService.renameDevice(
      req.user.tenantId,
      id,
      dto.device_name,
      req.user,
    );
  }
}
