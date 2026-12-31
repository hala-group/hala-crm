import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Put,
  Param,
  Query,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  UploadedFile,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { FilesInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { sendStored } from '../../common/storage';
import { FilesService, AuthContextUser } from './files.service';
import { QueryFilesDto } from './dto/query-files.dto';
import { RenameFileDto } from './dto/rename-file.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('files')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post('upload')
  @ApiOperation({ summary: 'Upload files (up to 50MB each)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
    }),
  )
  async uploadFiles(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @UploadedFiles() files: any[],
    @Body('targetUserId') targetUserId?: string,
  ) {
    return this.filesService.uploadFiles(tenantId, currentUser, files, targetUserId);
  }

  @Post('create-excel')
  @ApiOperation({ summary: 'Create a new blank Excel sheet' })
  async createBlankExcel(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Body() body: { name: string; targetUserId?: string },
  ) {
    return this.filesService.createBlankExcel(tenantId, currentUser, body);
  }

  @Get('my')
  @ApiOperation({ summary: 'Get current user files' })
  async getMyFiles(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Query() query: QueryFilesDto,
  ) {
    return this.filesService.getMyFiles(tenantId, currentUser, query);
  }

  @Get('admin/all')
  @ApiOperation({ summary: 'Admin: Get all files across all users' })
  async getAdminAllFiles(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Query() query: QueryFilesDto,
  ) {
    return this.filesService.getAdminAllFiles(tenantId, currentUser, query);
  }

  @Get('admin/users-summary')
  @ApiOperation({ summary: 'Admin: Get users summary with files count' })
  async getUsersFilesSummary(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
  ) {
    return this.filesService.getUsersFilesSummary(tenantId, currentUser);
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Download file' })
  async downloadFile(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const file = await this.filesService.getFileForAccess(tenantId, id, currentUser);
    res.attachment(file.display_name);
    await sendStored(res, file.storage_rel_path);
  }

  @Get(':id/stream')
  @ApiOperation({ summary: 'Stream file for direct browser viewing' })
  async streamFile(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const file = await this.filesService.getFileForAccess(tenantId, id, currentUser);
    await sendStored(res, file.storage_rel_path, {
      'Content-Type': file.mime_type || 'application/octet-stream',
      'Content-Disposition': `inline; filename="${encodeURIComponent(file.display_name)}"`,
    });
  }

  @Patch(':id/rename')
  @ApiOperation({ summary: 'Rename file display name' })
  async renameFile(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Param('id') id: string,
    @Body() dto: RenameFileDto,
  ) {
    return this.filesService.renameFile(tenantId, id, dto.displayName, currentUser);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete file' })
  async deleteFile(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Param('id') id: string,
  ) {
    return this.filesService.deleteFile(tenantId, id, currentUser);
  }

  @Put(':id/excel-save')
  @ApiOperation({ summary: 'Save modified Excel file content' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 50 * 1024 * 1024 },
    }),
  )
  async saveExcelFile(
    @TenantId() tenantId: string,
    @CurrentUser() currentUser: AuthContextUser,
    @Param('id') id: string,
    @UploadedFile() file: any,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('لم يتم استلام محتوى الملف لحفظه');
    }
    return this.filesService.saveExcelFile(tenantId, id, file.buffer, currentUser);
  }
}
