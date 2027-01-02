import {
  Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res, UploadedFile, UploadedFiles, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { DriveConnectionService } from './drive-connection.service';
import { DriveService, type UploadedDriveFile } from './drive.service';
import {
  ChangeDriveItemDto, CreateDriveFolderDto, FinishDriveDto, ListDriveDto, ReplaceDriveFileDto, SetDriveAccessDto, StartDriveDto, UploadToDriveDto,
} from './dto/drive.dto';

const LIMITS = { fileSize: 50 * 1024 * 1024 };

@ApiTags('drive')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('drive')
export class DriveController {
  constructor(private readonly connection: DriveConnectionService, private readonly drive: DriveService) {}

  @Get('google')
  @ApiOperation({ summary: 'Whether the Google Drive of the company is connected, and how it is doing' })
  status(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.connection.status(tenantId, user);
  }

  @Post('google/start')
  @HttpCode(200)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: the address of the Google page on which the access is allowed' })
  @ApiResponse({ status: 503, description: 'The server is not set up for Google Drive' })
  start(@Body() dto: StartDriveDto, @CurrentUser() user: SessionUser) {
    return this.connection.start(user, dto.origin, dto.contacts);
  }

  @Post('google/finish')
  @HttpCode(200)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: store the connection after coming back from Google' })
  @ApiResponse({ status: 409, description: 'Another Google account is connected' })
  finish(@TenantId() tenantId: string, @Body() dto: FinishDriveDto, @CurrentUser() user: SessionUser) {
    return this.connection.finish(tenantId, user, dto.code, dto.state);
  }

  @Delete('google')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: disconnect the Google account. The files stay there' })
  disconnect(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.connection.disconnect(tenantId, user);
  }

  @Delete('google/contacts')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: stop putting customers into the contacts of the account. Those already there stay' })
  stopContacts(@TenantId() tenantId: string, @CurrentUser() user: SessionUser) {
    return this.connection.stopContacts(tenantId, user);
  }

  @Get('items')
  @ApiOperation({ summary: 'The contents of a folder, as far as the user may see them' })
  list(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Query() query: ListDriveDto) {
    return this.drive.list(tenantId, user, query.folder_id, query.search);
  }

  @Post('folders')
  @ApiOperation({ summary: 'Make a folder' })
  createFolder(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: CreateDriveFolderDto) {
    return this.drive.createFolder(tenantId, user, dto.parent_id, dto.name);
  }

  @Post('upload')
  @ApiOperation({ summary: 'Upload files to a folder (up to 50MB each)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FilesInterceptor('files', 10, { limits: LIMITS }))
  upload(
    @TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Body() dto: UploadToDriveDto, @UploadedFiles() files: UploadedDriveFile[],
  ) {
    return this.drive.upload(tenantId, user, dto.parent_id, files);
  }

  @Get('items/:id/content')
  @ApiOperation({ summary: 'The file, or a document of Google as PDF or Excel' })
  async content(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string, @Res() res: Response) {
    const { name, type, stream } = await this.drive.open(tenantId, user, id);
    // Always a download, so that no file can run as a page of this server.
    res.attachment(name);
    res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    // When either side stops, the connection is closed and the browser sees an incomplete file.
    await pipeline(stream, res).catch(() => res.destroy());
  }

  @Put('items/:id/content')
  @ApiOperation({ summary: 'Upload a new version of a file' })
  @ApiResponse({ status: 409, description: 'The file changed since the version that the user saw' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: LIMITS }))
  replace(
    @TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: ReplaceDriveFileDto,
    @UploadedFile() file: UploadedDriveFile | undefined,
  ) {
    return this.drive.replace(tenantId, user, id, file, dto.modified_at);
  }

  @Patch('items/:id')
  @ApiOperation({ summary: 'Rename a file or folder, or move it to another folder' })
  change(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: ChangeDriveItemDto) {
    return this.drive.change(tenantId, user, id, dto);
  }

  @Delete('items/:id')
  @ApiOperation({ summary: 'Move a file or folder to the trash at Google' })
  remove(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.drive.remove(tenantId, user, id);
  }

  @Get('items/:id/access')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: who may do what in a folder' })
  access(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.drive.accessOf(tenantId, user, id);
  }

  @Put('items/:id/access')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Admin: change who may do what in a folder' })
  setAccess(@TenantId() tenantId: string, @CurrentUser() user: SessionUser, @Param('id') id: string, @Body() dto: SetDriveAccessDto) {
    return this.drive.setAccess(tenantId, user, id, dto);
  }
}
