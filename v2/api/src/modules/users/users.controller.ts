import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { UsersService, UserWorkloadStats, ReassignDataResult } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SetStatusDto } from './dto/set-status.dto';
import { ReassignDataDto } from './dto/reassign-data.dto';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { User, UserRole } from './entities/user.entity';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
  @ApiOperation({ summary: 'Get all users for the current tenant' })
  @ApiResponse({ status: 200, description: 'List of users' })
  findAll(@TenantId() tenantId: string, @CurrentUser() user: any): Promise<User[]> {
    return this.usersService.findAllByTenant(tenantId, user);
  }

  @Get('supervisors')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'Get list of active sales supervisors for team assignment' })
  @ApiResponse({ status: 200, description: 'List of sales supervisors' })
  findSupervisors(@TenantId() tenantId: string): Promise<User[]> {
    return this.usersService.findAllSupervisors(tenantId);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Create a new user (Admin only)' })
  @ApiResponse({ status: 201, description: 'User created successfully' })
  create(
    @TenantId() tenantId: string,
    @Body() createUserDto: CreateUserDto,
  ): Promise<User> {
    return this.usersService.create(tenantId, createUserDto);
  }

  @Patch(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update user profile (Admin only)' })
  @ApiResponse({ status: 200, description: 'User updated successfully' })
  update(
    @TenantId() tenantId: string,
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
  ): Promise<User> {
    return this.usersService.updateUser(tenantId, id, updateUserDto);
  }

  @Patch(':id/status')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Activate or deactivate a user (Admin only)' })
  @ApiResponse({ status: 200, description: 'User status updated successfully' })
  setStatus(
    @TenantId() tenantId: string,
    @Param('id') id: string,
    @Body() setStatusDto: SetStatusDto,
  ): Promise<User> {
    return this.usersService.setActiveStatus(tenantId, id, setStatusDto.is_active);
  }

  @Get(':id/workload-stats')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'Get user workload stats for reassignment (Admin & Supervisor)' })
  @ApiResponse({ status: 200, description: 'Workload statistics for user' })
  getWorkloadStats(
    @TenantId() tenantId: string,
    @Param('id') id: string,
  ): Promise<UserWorkloadStats> {
    return this.usersService.getUserWorkloadStats(tenantId, id);
  }

  @Post('reassign-data')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
  @ApiOperation({ summary: 'Reassign leads and orders from one user to another (Admin & Supervisor)' })
  @ApiResponse({ status: 200, description: 'Reassignment executed successfully' })
  reassignData(
    @TenantId() tenantId: string,
    @Body() dto: ReassignDataDto,
    @CurrentUser() user: any,
  ): Promise<ReassignDataResult> {
    return this.usersService.reassignUserData(tenantId, dto, user);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Delete a user (Admin only)' })
  @ApiResponse({ status: 200, description: 'User deleted successfully' })
  remove(@TenantId() tenantId: string, @Param('id') id: string): Promise<void> {
    return this.usersService.deleteUser(tenantId, id);
  }

  @Patch(':id/reset-password')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Directly reset password for a user (Admin only)' })
  @ApiResponse({ status: 200, description: 'Password reset successfully' })
  resetPassword(
    @TenantId() tenantId: string,
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
  ): Promise<{ success: boolean; message: string }> {
    return this.usersService.resetPassword(tenantId, id, dto.new_password);
  }
}
