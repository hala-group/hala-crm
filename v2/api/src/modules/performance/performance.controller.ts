import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { PerformanceService } from './performance.service';
import { PerformanceFilterDto } from './dto/performance-filter.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('performance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('performance')
export class PerformanceController {
  constructor(private readonly performanceService: PerformanceService) {}

  @Get('kpis')
  @ApiOperation({ summary: 'Get key performance indicators (KPIs) (Admin only)' })
  @ApiResponse({ status: 200, description: 'KPI data returned successfully' })
  getKpis(
    @TenantId() tenantId: string,
    @Query() filter: PerformanceFilterDto,
  ) {
    return this.performanceService.getKpis(tenantId, filter);
  }

  @Get('leaderboard')
  @ApiOperation({ summary: 'Get sales leaderboard (Admin only)' })
  @ApiResponse({ status: 200, description: 'Leaderboard data returned successfully' })
  getLeaderboard(
    @TenantId() tenantId: string,
    @Query() filter: PerformanceFilterDto,
  ) {
    return this.performanceService.getLeaderboard(tenantId, filter);
  }
}
