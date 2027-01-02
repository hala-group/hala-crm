import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { IsObjectIdPipe } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { CreatePasswordDto, UpdatePasswordDto } from './dto/password.dto';
import { PasswordsService } from './passwords.service';

@ApiTags('Passwords')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('passwords')
export class PasswordsController {
  constructor(private readonly passwords: PasswordsService) {}

  @Get()
  @ApiOperation({ summary: 'The sign-ins that the user was given, without the passwords' })
  findAll(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.passwords.findAll(tenantId, user);
  }

  @Post(':id/reveal')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'One password with its notes. Every call is written to the audit log' })
  @ApiResponse({ status: 404, description: 'No such password, or not given to this user' })
  reveal(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.passwords.reveal(tenantId, user, id);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Keep a sign-in, and choose who may see it' })
  create(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: CreatePasswordDto) {
    return this.passwords.create(tenantId, user, dto);
  }

  @Put(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Replace the details and the audience, and the password if it is sent' })
  update(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string, @Body() dto: UpdatePasswordDto) {
    return this.passwords.update(tenantId, user, id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Delete it' })
  remove(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id', IsObjectIdPipe) id: string) {
    return this.passwords.remove(tenantId, user, id);
  }
}
