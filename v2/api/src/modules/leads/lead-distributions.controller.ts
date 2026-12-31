import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { IsObjectIdPipe } from '@nestjs/mongoose';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { IMPORT_MAX_BYTES } from '../directory/import-file';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import {
  CreateDistributionDto, DistributionFileDto, DistributionItemsDto, DistributionListDto, TransferQueueDto,
} from './dto/lead-distribution.dto';
import type { ListFile } from './lead-distributions.service';
import { LeadDistributionsService } from './lead-distributions.service';
import { LeadQueueService } from './lead-queue.service';

const oneFile = () => FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES } });

@ApiTags('Lead distributions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('lead-distributions')
export class LeadDistributionsController {
  constructor(
    private readonly distributions: LeadDistributionsService,
    private readonly queue: LeadQueueService,
  ) {}

  @Get('current')
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
  @ApiOperation({ summary: 'The current batch of the signed-in employee. Opens the next one when the last has all its feedback' })
  @ApiResponse({ status: 200, description: 'The leads that still need feedback, and the progress' })
  current(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.queue.current(tenantId, user.id);
  }

  @Post('preview')
  @HttpCode(200)
  @UseInterceptors(oneFile())
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Read an Excel or CSV file. Stores nothing' })
  @ApiResponse({ status: 200, description: 'The headers or, with a mapping, how many numbers can be given out and why others cannot' })
  preview(@TenantId() tenantId: string, @Body() dto: DistributionFileDto, @UploadedFile() file: ListFile) {
    return this.distributions.preview(tenantId, dto, file);
  }

  @Post()
  @UseInterceptors(oneFile())
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Give the numbers of a file to employees, in batches' })
  @ApiResponse({ status: 201, description: 'How many numbers were given out' })
  create(
    @TenantId() tenantId: string, @Body() dto: CreateDistributionDto, @UploadedFile() file: ListFile, @CurrentUser() user: SessionUser,
  ) {
    return this.distributions.create(tenantId, dto, file, user);
  }

  @Get()
  @ApiOperation({ summary: 'The lists with the progress of each employee' })
  @ApiResponse({ status: 200, description: 'One page, newest first' })
  findAll(@TenantId() tenantId: string, @Query() query: DistributionListDto) {
    return this.distributions.findAll(tenantId, query);
  }

  @Get(':id/items')
  @ApiOperation({ summary: 'The numbers of a list with their feedback' })
  @ApiResponse({ status: 200, description: 'One page, in the order of the file' })
  items(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Query() query: DistributionItemsDto) {
    return this.distributions.itemsOf(tenantId, id, query);
  }

  @Post(':id/transfer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Give the unfinished numbers of one employee to another' })
  @ApiResponse({ status: 200, description: 'How many numbers were moved' })
  transfer(
    @TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Body() dto: TransferQueueDto, @CurrentUser() user: SessionUser,
  ) {
    return this.distributions.transfer(tenantId, id, dto, user);
  }

  @Delete(':id/waiting')
  @ApiOperation({ summary: 'Take back the numbers that no employee has seen yet' })
  @ApiResponse({ status: 200, description: 'How many numbers were taken back' })
  cancel(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.distributions.cancel(tenantId, id, user);
  }
}
