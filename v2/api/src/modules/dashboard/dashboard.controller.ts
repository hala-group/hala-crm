import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { DashboardFilterDto } from './dto/dashboard-filter.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Get aggregated dashboard summary (KPIs, Funnel, Recent Activity)' })
  @ApiResponse({ status: 200, description: 'Dashboard summary data returned successfully' })
  getSummary(
    @TenantId() tenantId: string,
    @CurrentUser() user: any,
    @Query() filter: DashboardFilterDto,
  ) {
    if (user && (user.role === 'sales_rep' || user.role === 'tech_support')) {
      filter.user_id = user.userId || user.id;
    }
    return this.dashboardService.getSummary(tenantId, filter, user);
  }
}
