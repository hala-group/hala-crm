import { Body, Controller, Delete, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../users/entities/user.entity';
import type { SessionUser } from '../session/session.service';
import { FinishGoogleCalendarDto, StartGoogleCalendarDto } from './dto/google-calendar.dto';
import { GoogleCalendarService } from './google-calendar.service';

/** Administrators only. Each manages the connection of their own account. */
@ApiTags('calendar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('calendar/google')
export class GoogleCalendarController {
  constructor(private readonly calendar: GoogleCalendarService) {}

  @Get()
  @ApiOperation({ summary: 'Whether the own Google account is connected, and how it is doing' })
  status(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.calendar.status(tenantId, user.id);
  }

  @Post('start')
  @HttpCode(200)
  @ApiOperation({ summary: 'The address of the Google page on which the user allows the access' })
  @ApiResponse({ status: 503, description: 'The server is not set up for Google' })
  start(@Body() dto: StartGoogleCalendarDto, @CurrentUser() user: SessionUser) {
    return this.calendar.start(user, dto.origin);
  }

  @Post('finish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Store the connection after the user came back from Google' })
  @ApiResponse({ status: 409, description: 'Another Google account is connected' })
  finish(@TenantId() tenantId: string, @Body() dto: FinishGoogleCalendarDto, @CurrentUser() user: SessionUser) {
    return this.calendar.finish(tenantId, user, dto.code, dto.state);
  }

  @Delete()
  @ApiOperation({ summary: 'Delete the calendars of the CRM from the Google account and disconnect it' })
  @ApiResponse({ status: 503, description: 'Google does not answer; the connection stays' })
  disconnect(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.calendar.disconnect(tenantId, user.id);
  }
}
