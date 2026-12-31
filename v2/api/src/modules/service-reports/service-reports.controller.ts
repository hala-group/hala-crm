import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { ServiceReportExportDto, ServiceReportFilterDto, ServiceReportListDto } from './dto/service-report.dto';
import { ServiceReportsService } from './service-reports.service';

@ApiTags('service-reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
@Controller('service-reports')
export class ServiceReportsController {
  constructor(private readonly reports: ServiceReportsService) {}

  @Get()
  @ApiOperation({ summary: 'Leads, conversion, orders and sales of each service' })
  @ApiResponse({ status: 200, description: 'One row per service, and a total that counts nobody twice' })
  report(@TenantId() tenantId: string, @Query() filter: ServiceReportFilterDto, @CurrentUser() user: SessionUser) {
    return this.reports.report(tenantId, filter, user);
  }

  @Get('options')
  @ApiOperation({ summary: 'Services, employees and lead sources to filter by' })
  @ApiResponse({ status: 200, description: 'Only those the user may see' })
  options(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.reports.options(tenantId, user);
  }

  @Get('records')
  @ApiOperation({ summary: 'The leads or orders behind one number of the report' })
  @ApiResponse({ status: 200, description: 'One page; its total equals the number' })
  records(@TenantId() tenantId: string, @Query() query: ServiceReportListDto, @CurrentUser() user: SessionUser) {
    return this.reports.list(tenantId, query, user);
  }

  @Get('export')
  @ApiOperation({ summary: 'The report and its records, or the list behind one number, as an Excel file' })
  @ApiResponse({ status: 200, description: 'Excel file' })
  async export(
    @TenantId() tenantId: string,
    @Query() query: ServiceReportExportDto,
    @CurrentUser() user: SessionUser,
    @Res() res: Response,
  ) {
    const buffer = await this.reports.workbook(tenantId, query, user);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="hala-service-report.xlsx"',
    });
    res.end(buffer);
  }
}
