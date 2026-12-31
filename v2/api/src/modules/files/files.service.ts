import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { Contains, In, InjectRepository, Repository, Where } from '../../database';
import { UserFile } from './entities/user-file.entity';
import { User } from '../users/entities/user.entity';
import { QueryFilesDto } from './dto/query-files.dto';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import * as ExcelJS from 'exceljs';
import { sanitizeUploadedFileName } from '../../common/utils/file-name.util';
import { fileStore } from '../../common/storage';

export interface UploadableFile {
  fieldname?: string;
  originalname: string;
  encoding?: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface AuthContextUser {
  userId?: string;
  id?: string;
  email?: string;
  role?: string;
  tenantId?: string;
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @InjectRepository(UserFile)
    private readonly filesRepo: Repository<UserFile>,
    @InjectRepository(User)
    private readonly usersRepo: Repository<User>,
  ) {}

  private repairSingleFileEntity(file: UserFile): UserFile {
    if (!file) return file;
    const fixedDisplay = sanitizeUploadedFileName(file.display_name);
    const fixedOriginal = sanitizeUploadedFileName(file.original_name);
    if (fixedDisplay !== file.display_name || fixedOriginal !== file.original_name) {
      file.display_name = fixedDisplay;
      file.original_name = fixedOriginal;
      this.filesRepo
        .update(file.id, {
          display_name: fixedDisplay,
          original_name: fixedOriginal,
        })
        .catch((err) => {
          this.logger.warn(`Could not persist auto-repair for file ${file.id}: ${err?.message}`);
        });
    }
    return file;
  }

  private repairCorruptedFileEntities(files: UserFile[]): UserFile[] {
    return files.map((f) => this.repairSingleFileEntity(f));
  }

  private getUserId(user: AuthContextUser): string {
    return user.userId || user.id || '';
  }

  private isAdmin(user: AuthContextUser): boolean {
    return user.role?.toLowerCase() === 'admin';
  }

  private isExcelFile(ext: string, mime: string): boolean {
    const cleanExt = ext.replace('.', '').toLowerCase();
    const excelExts = ['xlsx', 'xls', 'csv'];
    const excelMimes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'text/csv',
      'application/csv',
    ];
    return excelExts.includes(cleanExt) || excelMimes.includes(mime);
  }

  /**
   * Upload multiple files
   */
  async uploadFiles(
    tenantId: string,
    currentUser: AuthContextUser,
    files: UploadableFile[],
    targetUserId?: string,
  ): Promise<UserFile[]> {
    if (!files || files.length === 0) {
      throw new BadRequestException('لم يتم إرسال أي ملف للرفع');
    }

    const currentUserId = this.getUserId(currentUser);
    let ownerId = currentUserId;

    // Admin can upload on behalf of another user
    if (targetUserId && targetUserId !== currentUserId) {
      if (!this.isAdmin(currentUser)) {
        throw new ForbiddenException('غير مصرح لك برفع ملفات لمستخدمين آخرين');
      }
      const targetUser = await this.usersRepo.findOne({
        where: { id: targetUserId, tenant_id: tenantId },
      });
      if (!targetUser) {
        throw new NotFoundException('المستخدم المحدد غير موجود');
      }
      ownerId = targetUserId;
    }

    const savedEntities: UserFile[] = [];

    for (const file of files) {
      const sanitizedName = sanitizeUploadedFileName(file.originalname);
      const ext = path.extname(sanitizedName) || path.extname(file.originalname) || '';
      const cleanExt = ext.replace('.', '').toLowerCase();
      const uniqueId = uuidv4().substring(0, 8);
      const safeStoredName = `${Date.now()}_${uniqueId}${ext}`;
      const relPath = `files/${tenantId}/${ownerId}/${safeStoredName}`;
      await fileStore().write(relPath, file.buffer);

      const isExcel = this.isExcelFile(ext, file.mimetype);

      const fileRecord = this.filesRepo.create({
        tenant_id: tenantId,
        owner_id: ownerId,
        uploaded_by_id: currentUserId,
        original_name: sanitizedName,
        display_name: sanitizedName,
        stored_name: safeStoredName,
        mime_type: file.mimetype || 'application/octet-stream',
        extension: cleanExt,
        size_bytes: file.size,
        is_excel: isExcel,
        storage_rel_path: relPath,
      });

      const saved = await this.filesRepo.save(fileRecord);
      savedEntities.push(saved);
    }

    return savedEntities;
  }

  /**
   * إنشاء ملف إكسيل فارغ مباشرة في النظام
   */
  async createBlankExcel(
    tenantId: string,
    currentUser: AuthContextUser,
    dto: { name: string; targetUserId?: string },
  ): Promise<UserFile> {
    const rawName = (dto?.name || 'جدول بيانات جديد').trim();
    const cleanBaseName = rawName.replace(/\.xlsx$/i, '').trim() || 'جدول بيانات جديد';
    const fileName = `${cleanBaseName}.xlsx`;
    const sanitizedName = sanitizeUploadedFileName(fileName);
    const currentUserId = this.getUserId(currentUser);

    let ownerId = currentUserId;
    if (dto?.targetUserId && dto.targetUserId !== currentUserId && this.isAdmin(currentUser)) {
      ownerId = dto.targetUserId;
    }

    const uniqueId = uuidv4().substring(0, 8);
    const safeStoredName = `${Date.now()}_${uniqueId}.xlsx`;
    const relPath = `files/${tenantId}/${ownerId}/${safeStoredName}`;

    // إنشاء مصنف إكسيل مع ورقة عمل افتراضية من اليمين لليسار (RTL)
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Hala CRM';
    workbook.lastModifiedBy = 'Hala CRM';
    workbook.created = new Date();
    workbook.modified = new Date();
    const sheet = workbook.addWorksheet('ورقة 1');
    sheet.views = [{ rightToLeft: true }];

    const buffer = await workbook.xlsx.writeBuffer();
    await fileStore().write(relPath, Buffer.from(buffer));

    const fileRecord = this.filesRepo.create({
      tenant_id: tenantId,
      owner_id: ownerId,
      uploaded_by_id: currentUserId,
      original_name: sanitizedName,
      display_name: sanitizedName,
      stored_name: safeStoredName,
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extension: 'xlsx',
      size_bytes: buffer.byteLength,
      is_excel: true,
      storage_rel_path: relPath,
    });

    return await this.filesRepo.save(fileRecord);
  }

  /**
   * Get files owned by the current user
   */
  async getMyFiles(
    tenantId: string,
    currentUser: AuthContextUser,
    query: QueryFilesDto,
  ): Promise<UserFile[]> {
    const ownerId = this.getUserId(currentUser);
    const where = this.matching(tenantId, query);
    where.owner_id = ownerId;
    if (query.search) {
      const matches = Contains(query.search);
      where.or = [{ display_name: matches }, { original_name: matches }];
    }

    const files = await this.filesRepo.find({ where, order: { created_at: 'DESC' } });
    return this.repairCorruptedFileEntities(files);
  }

  private matching(tenantId: string, query: QueryFilesDto): Where<UserFile> {
    const where: Where<UserFile> = { tenant_id: tenantId };
    if (query.isExcel !== undefined) where.is_excel = query.isExcel;
    if (query.extension) where.extension = query.extension.toLowerCase();
    return where;
  }

  /**
   * Admin: Get all files across all users in the tenant
   */
  async getAdminAllFiles(
    tenantId: string,
    currentUser: AuthContextUser,
    query: QueryFilesDto,
  ): Promise<UserFile[]> {
    if (!this.isAdmin(currentUser)) {
      throw new ForbiddenException('صلاحية المدير مطلوبة للاطلاع على كافة الملفات');
    }

    const where = this.matching(tenantId, query);
    if (query.userId) where.owner_id = query.userId;
    if (query.search) {
      const matches = Contains(query.search);
      const owners = await this.usersRepo.find({
        where: { tenant_id: tenantId, name: matches },
        select: { id: true },
      });
      where.or = [
        { display_name: matches },
        { original_name: matches },
        { owner_id: In(owners.map((owner) => owner.id)) },
      ];
    }

    const files = await this.filesRepo.find({
      where,
      relations: { owner: true, uploaded_by: true },
      order: { created_at: 'DESC' },
    });
    return this.repairCorruptedFileEntities(files);
  }

  /**
   * Admin: Get summary of users with file counts & total size
   */
  async getUsersFilesSummary(
    tenantId: string,
    currentUser: AuthContextUser,
  ): Promise<any[]> {
    if (!this.isAdmin(currentUser)) {
      throw new ForbiddenException('صلاحية المدير مطلوبة');
    }

    const users = await this.usersRepo.find({
      where: { tenant_id: tenantId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        is_active: true,
      },
      order: { name: 'ASC' },
    });

    const stats = await this.filesRepo.aggregate<{
      _id: string;
      fileCount: number;
      totalSizeBytes: number;
    }>({ tenant_id: tenantId }, [
      { $group: { _id: '$owner_id', fileCount: { $sum: 1 }, totalSizeBytes: { $sum: '$size_bytes' } } },
    ]);
    const statsMap = new Map(stats.map((row) => [row._id, row]));

    return users.map((u) => {
      const userStat = statsMap.get(u.id) || { fileCount: 0, totalSizeBytes: 0 };
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        is_active: u.is_active,
        fileCount: userStat.fileCount,
        totalSizeBytes: userStat.totalSizeBytes,
      };
    });
  }

  /**
   * Verify access and get file metadata
   */
  async getFileForAccess(
    tenantId: string,
    fileId: string,
    currentUser: AuthContextUser,
  ): Promise<UserFile> {
    const file = await this.filesRepo.findOne({
      where: { id: fileId, tenant_id: tenantId },
      relations: { owner: true },
    });

    if (!file) {
      throw new NotFoundException('الملف غير موجود');
    }

    this.repairSingleFileEntity(file);

    const currentUserId = this.getUserId(currentUser);
    const hasAccess = file.owner_id === currentUserId || this.isAdmin(currentUser);

    if (!hasAccess) {
      throw new ForbiddenException('غير مصرح لك بالوصول إلى هذا الملف');
    }

    return file;
  }

  /**
   * Rename display name
   */
  async renameFile(
    tenantId: string,
    fileId: string,
    displayName: string,
    currentUser: AuthContextUser,
  ): Promise<UserFile> {
    const file = await this.getFileForAccess(tenantId, fileId, currentUser);
    file.display_name = displayName.trim();
    return this.filesRepo.save(file);
  }

  /**
   * Delete file from storage and database
   */
  async deleteFile(
    tenantId: string,
    fileId: string,
    currentUser: AuthContextUser,
  ): Promise<{ success: boolean; message: string }> {
    const file = await this.getFileForAccess(tenantId, fileId, currentUser);

    try {
      await fileStore().remove(file.storage_rel_path);
    } catch (err: any) {
      this.logger.warn(`Could not remove the stored file of ${file.id}: ${err?.message}`);
    }

    await this.filesRepo.remove(file);
    return { success: true, message: 'تم حذف الملف بنجاح' };
  }

  /**
   * Save edited Excel content back to file
   */
  async saveExcelFile(
    tenantId: string,
    fileId: string,
    fileBuffer: Buffer,
    currentUser: AuthContextUser,
  ): Promise<UserFile> {
    const file = await this.getFileForAccess(tenantId, fileId, currentUser);

    if (!file.is_excel) {
      throw new BadRequestException('هذا الملف ليس ملف إكسيل');
    }

    await fileStore().write(file.storage_rel_path, fileBuffer);

    // Update size & updated_at
    file.size_bytes = fileBuffer.length;
    file.updated_at = new Date();

    return this.filesRepo.save(file);
  }
}
