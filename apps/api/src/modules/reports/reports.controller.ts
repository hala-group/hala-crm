import { Body, Controller, Get, Inject, Patch, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { reportAccountQuerySchema, reportQuerySchema, reportSettingsUpdateSchema } from '@hala/shared';
import { type Response } from 'express';
import { CheckPolicy } from '../../common/check-policy.decorator.js';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { ReportsService } from './reports.service.js';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Get('capabilities')
  @CheckPolicy('reports:read')
  @ApiOperation({ summary: 'Return whether management reports are enabled for the current tenant and user' })
  capabilities(@Req() request: AuthenticatedRequest) { return this.reports.capabilities(request.principal); }

  @Get('accounts')
  @CheckPolicy('reports:read')
  @ApiOperation({ summary: 'List WhatsApp numbers visible to the current user for reports' })
  accounts(@Req() request: AuthenticatedRequest) { return this.reports.accountsFor(request.principal); }

  @Get('users')
  @CheckPolicy('reports:read')
  @ApiOperation({ summary: 'List active members of an authorized WhatsApp number for employee filtering' })
  @ApiQuery({ name: 'accountId', required: false, type: String })
  users(@Req() request: AuthenticatedRequest, @Query({ schema: reportAccountQuerySchema }) query: unknown) {
    const input = reportAccountQuerySchema.parse(query);
    return this.reports.usersFor(request.principal, input.accountId);
  }

  @Get('settings')
  @CheckPolicy('reports:read')
  @ApiOperation({ summary: 'Read report business hours and holiday settings' })
  settings(@Req() request: AuthenticatedRequest) { return this.reports.getSettings(request.principal); }

  @Patch('settings')
  @CheckPolicy('reports:manage_settings')
  @ApiOperation({ summary: 'Confirm and save the tenant business hours and holiday dates used by reply metrics' })
  updateSettings(@Req() request: AuthenticatedRequest, @Body({ schema: reportSettingsUpdateSchema }) body: unknown) {
    return this.reports.updateSettings(request.principal, body);
  }

  @Get('export')
  @CheckPolicy('reports:export')
  @ApiOperation({ summary: 'Export the same filtered management report metrics as a formula-safe UTF-8 CSV' })
  @ApiQuery({ name: 'from', required: true, type: String, description: 'ISO 8601 period start, inclusive' })
  @ApiQuery({ name: 'to', required: true, type: String, description: 'ISO 8601 period end, exclusive' })
  @ApiQuery({ name: 'accountId', required: false, type: String })
  @ApiQuery({ name: 'userId', required: false, type: String })
  async export(@Req() request: AuthenticatedRequest, @Query({ schema: reportQuerySchema }) query: unknown, @Res() response: Response) {
    const input = reportQuerySchema.parse(query);
    const { csv } = await this.reports.exportCsv(request.principal, input);
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', 'attachment; filename="hala-management-report.csv"');
    response.send(csv);
  }

  @Get()
  @CheckPolicy('reports:read')
  @ApiOperation({ summary: 'Calculate tenant and account-scoped management metrics for a bounded period' })
  @ApiQuery({ name: 'from', required: true, type: String, description: 'ISO 8601 period start, inclusive' })
  @ApiQuery({ name: 'to', required: true, type: String, description: 'ISO 8601 period end, exclusive' })
  @ApiQuery({ name: 'accountId', required: false, type: String })
  @ApiQuery({ name: 'userId', required: false, type: String })
  generate(@Req() request: AuthenticatedRequest, @Query({ schema: reportQuerySchema }) query: unknown) {
    return this.reports.generate(request.principal, query);
  }
}
