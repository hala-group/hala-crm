import { Body, Controller, HttpCode, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import type { ImportedFile } from './directory-import.service';
import { DirectoryImportService } from './directory-import.service';
import { DirectoryService } from './directory.service';
import { DirectoryAssignDto, DirectorySearchDto, DirectorySelectionDto, ImportCommitDto, ImportFileDto } from './dto/directory.dto';
import { IMPORT_MAX_BYTES } from './import-file';

const oneFile = () => FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES } });

@ApiTags('directory')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR)
@Controller('directory')
export class DirectoryController {
  constructor(
    private readonly directory: DirectoryService,
    private readonly imports: DirectoryImportService,
  ) {}

  // Addresses of requests are logged, so what is searched for stays out of them.
  @Post('search')
  @HttpCode(200)
  @Roles(UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP)
  @ApiOperation({ summary: 'Companies or individuals that the user may see' })
  @ApiResponse({ status: 200, description: 'One page, and all countries of the directory to filter by' })
  search(@TenantId() tenantId: string, @Body() dto: DirectorySearchDto, @CurrentUser() user: SessionUser) {
    return this.directory.search(tenantId, dto, user);
  }

  @Post('assign')
  @HttpCode(200)
  @ApiOperation({ summary: 'Give records to one or more employees, or take their owner away' })
  @ApiResponse({ status: 409, description: 'The list has changed; nothing was assigned' })
  assign(@TenantId() tenantId: string, @Body() dto: DirectoryAssignDto, @CurrentUser() user: SessionUser) {
    return this.directory.assign(tenantId, dto, user);
  }

  @Post('delete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete records of the directory' })
  @ApiResponse({ status: 409, description: 'The list has changed; nothing was deleted' })
  remove(@TenantId() tenantId: string, @Body() dto: DirectorySelectionDto, @CurrentUser() user: SessionUser) {
    return this.directory.remove(tenantId, dto, user);
  }

  @Post('imports/preview')
  @HttpCode(200)
  @UseInterceptors(oneFile())
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Read an Excel or CSV file and compare it with the directory. Stores nothing' })
  @ApiResponse({ status: 200, description: 'The headers or, with a mapping, the result for each row' })
  preview(
    @TenantId() tenantId: string,
    @Body() dto: ImportFileDto,
    @UploadedFile() file: ImportedFile,
    @CurrentUser() user: SessionUser,
  ) {
    return this.imports.preview(tenantId, dto, file, user);
  }

  @Post('imports')
  @UseInterceptors(oneFile())
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Import a reviewed file, completely or not at all' })
  @ApiResponse({ status: 201, description: 'How many were created, updated, ignored and assigned' })
  @ApiResponse({ status: 409, description: 'The directory has changed since the review; nothing was imported' })
  commit(
    @TenantId() tenantId: string,
    @Body() dto: ImportCommitDto,
    @UploadedFile() file: ImportedFile,
    @CurrentUser() user: SessionUser,
  ) {
    return this.imports.commit(tenantId, dto, file, user);
  }
}
