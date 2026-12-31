import { Controller, Post, Body, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';
import { SearchPaymentsDto } from './dto/search-payments.dto';
import { UpdatePaymentStatusDto } from './dto/update-payment-status.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { SessionUser } from '../session/session.service';
import { TenantId } from '../../common/decorators/tenant-id.decorator';

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('search')
  @ApiOperation({ summary: 'Search payments globally (e.g. for supervisors)' })
  @ApiResponse({ status: 200, description: 'List of matching payments' })
  search(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Body() searchDto: SearchPaymentsDto,
  ) {
    return this.paymentsService.search(tenantId, searchDto, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get payment details' })
  @ApiResponse({ status: 200, description: 'Payment details' })
  @ApiResponse({ status: 404, description: 'Payment not found' })
  findOne(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.paymentsService.findOne(tenantId, id, user);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update payment status independently' })
  @ApiResponse({ status: 200, description: 'Payment status updated' })
  updateStatus(
    @TenantId() tenantId: string,
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body() updateDto: UpdatePaymentStatusDto,
  ) {
    return this.paymentsService.updateStatus(tenantId, id, updateDto, user);
  }
}
