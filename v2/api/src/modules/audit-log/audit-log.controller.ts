import { Controller, Post, Get, Body, UseGuards, Request, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Response } from 'express';
import { AuditLogService } from './audit-log.service';
import { SearchAuditLogsDto } from './dto/search-audit-logs.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('audit-logs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('audit-logs')
export class AuditLogController {
  constructor(private readonly auditLogService: AuditLogService) {}

  @Post('search')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'البحث والفلترة في سجل العمليات (للأدمن والمشرف)' })
  @ApiResponse({ status: 200, description: 'قائمة العمليات مع بيانات الترقيم' })
  async search(@Request() req: any, @Body() searchDto: SearchAuditLogsDto) {
    return this.auditLogService.search(req.user.tenantId, searchDto, req.user);
  }

  @Get('stats')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'إحصائيات ملخصة لعمليات النظام' })
  async getStats(@Request() req: any) {
    return this.auditLogService.getStats(req.user.tenantId, req.user);
  }

  @Post('export')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'تصدير سجل العمليات المفلتر إلى ملف CSV' })
  async exportCsv(@Request() req: any, @Body() searchDto: SearchAuditLogsDto, @Res() res: Response) {
    const csvData = await this.auditLogService.exportCsv(req.user.tenantId, searchDto, req.user);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=audit-logs.csv');
    return res.send(csvData);
  }
}
