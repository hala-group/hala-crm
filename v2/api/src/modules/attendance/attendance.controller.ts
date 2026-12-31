import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Res,
  Ip,
} from '@nestjs/common';
import { Response } from 'express';
import { AttendanceService } from './attendance.service';
import { PresenceService } from './presence.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole, User } from '../users/entities/user.entity';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { QueryAttendanceDto, HeartbeatDto } from './dto/query-attendance.dto';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';

@ApiTags('Attendance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly presence: PresenceService,
  ) {}

  @Post('heartbeat')
  @ApiOperation({ summary: 'Sent every minute while the CRM is open: records when the user was last seen and last active' })
  async heartbeat(
    @TenantId() tenantId: string,
    @CurrentUser() user: User,
    @Body() dto: HeartbeatDto,
    @Ip() ip: string,
  ) {
    await this.presence.seen(tenantId, user.id, dto.active);
    return this.attendanceService.recordHeartbeat(user, dto.deviceId, ip);
  }

  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @Get('report')
  @ApiOperation({ summary: 'Get attendance and tardiness report' })
  async getReport(
    @TenantId() tenantId: string,
    @Query() query: QueryAttendanceDto,
    @CurrentUser() user: User,
  ) {
    return this.attendanceService.getAttendanceReport(tenantId, query, user);
  }

  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @Get('export')
  @ApiOperation({ summary: 'Export attendance report to Excel' })
  async exportExcel(
    @TenantId() tenantId: string,
    @Query() query: QueryAttendanceDto,
    @CurrentUser() user: User,
    @Res() res: Response,
  ) {
    const buffer = await this.attendanceService.exportExcel(tenantId, query, user);
    const filename = `attendance-report-${query.startDate || 'all'}-to-${query.endDate || 'all'}.xlsx`;

    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': buffer.length,
    });

    res.end(buffer);
  }
}
