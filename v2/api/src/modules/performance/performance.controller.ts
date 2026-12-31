import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { PerformanceService } from './performance.service';
import { PerformanceFilterDto } from './dto/performance-filter.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('performance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
@Controller('performance')
export class PerformanceController {
  constructor(private readonly performanceService: PerformanceService) {}

  @Get('kpis')
  @ApiOperation({ summary: 'Get key performance indicators (KPIs) (Admin & Supervisor)' })
  @ApiResponse({ status: 200, description: 'KPI data returned successfully' })
  getKpis(
    @TenantId() tenantId: string,
    @Query() filter: PerformanceFilterDto,
    @CurrentUser() user: any,
  ) {
    return this.performanceService.getKpis(tenantId, filter, user);
  }

  @Get('leaderboard')
  @ApiOperation({ summary: 'Get sales leaderboard (Admin & Supervisor)' })
  @ApiResponse({ status: 200, description: 'Leaderboard data returned successfully' })
  getLeaderboard(
    @TenantId() tenantId: string,
    @Query() filter: PerformanceFilterDto,
    @CurrentUser() user: any,
  ) {
    return this.performanceService.getLeaderboard(tenantId, filter, user);
  }
}
