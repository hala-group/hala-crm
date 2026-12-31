import { Controller, Post, Body, Get, Param, Patch, Delete, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import { SearchNotificationsDto } from './dto/search-notifications.dto';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('my-notifications')
  @ApiOperation({ summary: 'Get notifications for current user' })
  @ApiResponse({ status: 200, description: 'List of notifications' })
  findForUser(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Query('user_id') queryUserId: string,
    @Query() searchDto: SearchNotificationsDto,
  ) {
    const userId = user?.id || queryUserId;
    return this.notificationsService.findForUser(tenantId, userId, searchDto);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a specific notification as read' })
  @ApiResponse({ status: 200, description: 'Notification marked as read' })
  markAsRead(@TenantId() tenantId: string, @CurrentUser() user: any, @Param('id') id: string) {
    return this.notificationsService.markAsRead(tenantId, user.id, id);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read for current user' })
  @ApiResponse({ status: 200, description: 'All notifications marked as read' })
  markAllAsRead(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body('user_id') bodyUserId: string,
  ) {
    const userId = user?.id || bodyUserId;
    return this.notificationsService.markAllAsRead(tenantId, userId);
  }

  @Post('device-token')
  @ApiOperation({ summary: 'Register or update FCM device token for push notifications' })
  @ApiResponse({ status: 201, description: 'Device token registered successfully' })
  registerDeviceToken(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body() dto: RegisterDeviceTokenDto & { user_id?: string },
  ) {
    const userId = user?.id || dto.user_id;
    return this.notificationsService.registerDeviceToken(tenantId, userId, dto);
  }

  @Delete('device-token')
  @ApiOperation({ summary: 'Deactivate FCM device token upon logout' })
  @ApiResponse({ status: 200, description: 'Device token deactivated' })
  removeDeviceToken(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Body('token') token: string,
    @Body('user_id') bodyUserId: string,
  ) {
    const userId = user?.id || bodyUserId;
    return this.notificationsService.removeDeviceToken(tenantId, userId, token);
  }
}
