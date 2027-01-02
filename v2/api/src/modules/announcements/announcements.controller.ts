import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { IsObjectIdPipe } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { AnnouncementsService } from './announcements.service';
import { AnnouncementDto } from './dto/announcement.dto';

@ApiTags('Announcements')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get('current')
  @ApiOperation({ summary: 'What the management tells the user now, and whether the user read it' })
  current(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.announcements.current(tenantId, user);
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'The user read it' })
  @ApiResponse({ status: 404, description: 'Not for this user, or no longer shown' })
  markRead(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.announcements.markRead(tenantId, user, id);
  }

  @Get()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'All announcements, with who read them' })
  findAll(@TenantId() tenantId: string) {
    return this.announcements.findAll(tenantId);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Tell something to everyone, or to some employees, roles and domains' })
  create(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: AnnouncementDto) {
    return this.announcements.create(tenantId, user, dto);
  }

  @Put(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Replace the text, the end and the audience' })
  update(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string, @Body() dto: AnnouncementDto) {
    return this.announcements.update(tenantId, user, id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Delete it, with its notifications' })
  remove(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.announcements.remove(tenantId, user, id);
  }
}
