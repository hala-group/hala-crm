import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { GoogleError } from '../../common/google/google-client';
import { sanitizeUploadedFileName } from '../../common/utils/file-name.util';
import { Contains, In, InjectRepository, Repository, type Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import type { SessionUser } from '../session/session.service';
import { User } from '../users/entities/user.entity';
import { DriveSyncService } from './drive-sync.service';
import { allows, DriveTree, isAdmin } from './drive-tree';
import type { SetDriveAccessDto } from './dto/drive.dto';
import { DriveAccess, DriveConnection, type DriveGrant, DriveItem, type DriveLevel } from './entities/drive.entities';
import { type GoogleFile, GoogleDriveClient } from './google-drive.client';

/** More than this is not shown at once. */
const LIST_LIMIT = 1000;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** In which form the documents of Google are sent. Others, such as forms and shortcuts, cannot be. */
const EXPORTS: Record<string, { type: string; extension: string }> = {
  'application/vnd.google-apps.document': { type: 'application/pdf', extension: 'pdf' },
  'application/vnd.google-apps.presentation': { type: 'application/pdf', extension: 'pdf' },
  'application/vnd.google-apps.drawing': { type: 'application/pdf', extension: 'pdf' },
  'application/vnd.google-apps.spreadsheet': { type: XLSX, extension: 'xlsx' },
};
const isOfGoogle = ({ mime_type }: DriveItem) => mime_type.startsWith('application/vnd.google-apps.');

export interface UploadedDriveFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

export interface DriveItemView {
  id: string;
  name: string;
  mime_type: string;
  is_folder: boolean;
  size: number | null;
  modified_at: Date | null;
  /** What the user can do with it, by the access in the CRM and by what Google lets the account do. */
  can_open: boolean;
  can_add: boolean;
  can_rename: boolean;
  can_replace: boolean;
  can_move: boolean;
  can_delete: boolean;
  /** The form in which a document of Google is sent. */
  export_as: string | null;
  /** For administrators. */
  has_own_access?: boolean;
  web_link?: string | null;
}

export interface DriveListing {
  folder: DriveItemView | null;
  path: { id: string; name: string }[];
  items: DriveItemView[];
  is_cut: boolean;
}

/** The files at Google, as far as the access of their folders lets each user. Changes are made at Google first. */
@Injectable()
export class DriveService {
  constructor(
    @InjectRepository(DriveConnection) private readonly connections: Repository<DriveConnection>,
    @InjectRepository(DriveItem) private readonly items: Repository<DriveItem>,
    @InjectRepository(DriveAccess) private readonly access: Repository<DriveAccess>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly google: GoogleDriveClient,
    private readonly sync: DriveSyncService,
    private readonly auditLog: AuditLogService,
  ) {}

  async list(tenant_id: string, user: SessionUser, folderId?: string, search?: string): Promise<DriveListing> {
    const tree = await this.treeFor(tenant_id, user);
    const folder = folderId ? await this.visible(tenant_id, tree, folderId) : null;
    if (folder && !folder.is_folder) throw new BadRequestException('هذا ملف وليس مجلداً');
    const text = search?.trim();
    const found = await this.items.find({
      where: { tenant_id, ...(text ? this.matching(tree, user, text) : folder ? { parent_id: folder.drive_id } : this.start(tree, user)) },
      order: { is_folder: 'DESC', name: 'ASC' }, take: LIST_LIMIT + 1,
    });
    return {
      folder: folder && this.view(folder, tree, user),
      // Folders above the one that the employee was given are not named.
      path: folder ? tree.pathTo(folder.drive_id).filter(({ drive_id }) => tree.levelIn(drive_id)).map(({ id, name }) => ({ id, name })) : [],
      items: found.slice(0, LIST_LIMIT).filter((item) => tree.levelOf(item)).map((item) => this.view(item, tree, user)),
      is_cut: found.length > LIST_LIMIT,
    };
  }

  async open(tenant_id: string, user: SessionUser, id: string): Promise<{ name: string; type: string; stream: Readable }> {
    const item = await this.visible(tenant_id, await this.treeFor(tenant_id, user), id);
    const form = EXPORTS[item.mime_type];
    if (item.is_folder || (isOfGoogle(item) && !form)) throw new BadRequestException('لا يمكن فتح هذا النوع من داخل النظام');
    const stream = await this.atGoogle(tenant_id, (_, access) => this.google.content(access, item.drive_id, form?.type));
    return { name: form ? `${item.name}.${form.extension}` : item.name, type: form?.type ?? (item.mime_type || 'application/octet-stream'), stream };
  }

  async createFolder(tenant_id: string, user: SessionUser, parentId: string, name: string): Promise<DriveItemView> {
    const tree = await this.treeFor(tenant_id, user);
    const parent = await this.folderToAddTo(tenant_id, tree, parentId);
    const file = await this.atGoogle(tenant_id, (_, access) => this.google.createFolder(access, name.trim(), parent.drive_id));
    return this.stored(tenant_id, user, file, AuditLogAction.CREATE, `إنشاء مجلد «${name.trim()}» في «${parent.name}»`);
  }

  async upload(tenant_id: string, user: SessionUser, parentId: string, files: UploadedDriveFile[]): Promise<DriveItemView[]> {
    if (!files?.length) throw new BadRequestException('لم يتم إرسال أي ملف للرفع');
    const tree = await this.treeFor(tenant_id, user);
    const parent = await this.folderToAddTo(tenant_id, tree, parentId);
    const views: DriveItemView[] = [];
    // One after the other, because each needs its size again in memory.
    for (const { originalname, mimetype, buffer } of files) {
      const name = sanitizeUploadedFileName(originalname);
      const file = await this.atGoogle(tenant_id, (_, access) =>
        this.google.upload(access, buffer, mimetype || 'application/octet-stream', { name, parentId: parent.drive_id }));
      views.push(await this.stored(tenant_id, user, file, AuditLogAction.CREATE, `رفع ملف «${name}» إلى «${parent.name}»`));
    }
    return views;
  }

  async replace(tenant_id: string, user: SessionUser, id: string, file: UploadedDriveFile | undefined, seen: string): Promise<DriveItemView> {
    const tree = await this.treeFor(tenant_id, user);
    const item = await this.visible(tenant_id, tree, id);
    if (!file?.buffer) throw new BadRequestException('لم يتم إرسال أي ملف للرفع');
    this.assertCan(this.view(item, tree, user).can_replace);
    const changed = await this.atGoogle(tenant_id, async (_, access) => {
      const now = await this.google.file(access, item.drive_id);
      if (new Date(now.modifiedTime ?? 0).getTime() !== new Date(seen).getTime())
        throw new ConflictException('تغيّر الملف بعد أن فتحته. حدّث الصفحة وراجع النسخة الجديدة أولاً.');
      return this.google.upload(access, file.buffer, item.mime_type || file.mimetype, { id: item.drive_id });
    });
    return this.stored(tenant_id, user, changed, AuditLogAction.UPDATE, `رفع نسخة جديدة من «${item.name}»`);
  }

  async change(tenant_id: string, user: SessionUser, id: string, { name, parent_id }: { name?: string; parent_id?: string }): Promise<DriveItemView> {
    const tree = await this.treeFor(tenant_id, user);
    const item = await this.visible(tenant_id, tree, id);
    const can = this.view(item, tree, user);
    const newName = name?.trim();
    if (newName !== undefined) this.assertCan(can.can_rename);
    let move: { from: string; to: string } | undefined;
    let target: DriveItem | undefined;
    if (parent_id !== undefined) {
      this.assertCan(can.can_move);
      target = await this.folderToAddTo(tenant_id, tree, parent_id);
      if (tree.pathTo(target.drive_id).some(({ drive_id }) => drive_id === item.drive_id))
        throw new BadRequestException('لا يمكن نقل المجلد إلى داخله');
      if (target.drive_id !== item.parent_id) move = { from: item.parent_id!, to: target.drive_id };
    }
    const file = await this.atGoogle(tenant_id, (_, access) => this.google.change(access, item.drive_id, newName ? { name: newName } : {}, move));
    const done = [newName && `تغيير اسم «${item.name}» إلى «${newName}»`, move && `نقل «${item.name}» إلى «${target!.name}»`].filter(Boolean);
    return this.stored(tenant_id, user, file, AuditLogAction.UPDATE, done.join('، ') || `تعديل «${item.name}»`);
  }

  /** Into the trash at Google, where it can be taken back. */
  async remove(tenant_id: string, user: SessionUser, id: string): Promise<{ success: true }> {
    const tree = await this.treeFor(tenant_id, user);
    const item = await this.visible(tenant_id, tree, id);
    this.assertCan(this.view(item, tree, user).can_delete);
    if (item.is_folder && tree.below(item.drive_id).some(({ drive_id }) => !allows(tree.levelIn(drive_id), 'manage')))
      throw new ForbiddenException('في هذا المجلد ما لا تملك صلاحية حذفه. اطلب ذلك من مدير النظام.');
    await this.atGoogle(tenant_id, async (connection, access) => {
      await this.google.change(access, item.drive_id, { trashed: true });
      await this.sync.forget(connection, [item.drive_id]);
    });
    this.record(tenant_id, user, item.id, item.name, AuditLogAction.DELETE, `نقل «${item.name}» إلى سلة المهملات في Drive`);
    return { success: true };
  }

  async accessOf(tenant_id: string, user: SessionUser, id: string) {
    const tree = await this.treeFor(tenant_id, user);
    const folder = await this.visible(tenant_id, tree, id);
    this.assertFolder(folder);
    const deciding = tree.decidingFolder(folder.drive_id);
    return {
      is_inherited: deciding?.drive_id !== folder.drive_id,
      /** Where the access comes from. Null: nobody has allowed anything, so only administrators see it. */
      from: deciding ? { id: deciding.id, name: deciding.name } : null,
      grants: deciding ? tree.grantsOf(deciding.drive_id) : [],
    };
  }

  async setAccess(tenant_id: string, user: SessionUser, id: string, { is_inherited, grants }: SetDriveAccessDto) {
    const folder = await this.visible(tenant_id, await this.treeFor(tenant_id, user), id);
    this.assertFolder(folder);
    const { drive_id } = folder;
    if (is_inherited) {
      await this.access.delete({ tenant_id, drive_id });
    } else {
      const values: DriveGrant[] = grants.map(({ user_id, role, level }) => (user_id ? { user_id, level } : { role, level }));
      const ids = values.flatMap(({ user_id }) => user_id ?? []);
      if (new Set(values.map(({ user_id, role }) => user_id ?? role)).size !== values.length)
        throw new BadRequestException('تكرر موظف أو دور في القائمة');
      if ((await this.users.count({ where: { tenant_id, id: In(ids) } })) !== ids.length)
        throw new BadRequestException('أحد الموظفين غير موجود');
      const current = await this.access.findOne({ where: { tenant_id, drive_id } });
      await this.access.save(current ? Object.assign(current, { grants: values }) : this.access.create({ tenant_id, drive_id, grants: values }));
    }
    void this.auditLog.log(tenant_id, {
      user_id: user.id, module: 'files', action: AuditLogAction.UPDATE, entity_type: 'drive_access', entity_id: folder.id, entity_name: folder.name,
      description: is_inherited ? `صلاحيات «${folder.name}» أصبحت مثل المجلد الأعلى` : `تغيير صلاحيات مجلد «${folder.name}»`,
      new_values: { is_inherited, grants: is_inherited ? [] : grants },
    });
    return this.accessOf(tenant_id, user, id);
  }

  private async treeFor(tenant_id: string, { id, role }: SessionUser): Promise<DriveTree> {
    const [folders, access] = await Promise.all([
      this.items.find({ where: { tenant_id, is_folder: true }, select: { id: true, drive_id: true, parent_id: true, name: true } }),
      this.access.find({ where: { tenant_id } }),
    ]);
    return new DriveTree(folders, access, { id, role });
  }

  private start(tree: DriveTree, user: SessionUser): Where<DriveItem> {
    return isAdmin(user) ? { parent_id: null } : { drive_id: In(tree.entries().map(({ drive_id }) => drive_id)) };
  }

  private matching(tree: DriveTree, user: SessionUser, text: string): Where<DriveItem> {
    if (isAdmin(user)) return { name: Contains(text) };
    const folders = In(tree.visible().map(({ drive_id }) => drive_id));
    return { name: Contains(text), or: [{ parent_id: folders, is_folder: false }, { drive_id: folders }] };
  }

  /** What the user cannot see is not there for them. */
  private async visible(tenant_id: string, tree: DriveTree, id: string): Promise<DriveItem> {
    const item = await this.items.findOne({ where: { tenant_id, id } });
    if (!item || !tree.levelOf(item)) throw new NotFoundException('الملف أو المجلد غير موجود');
    return item;
  }

  private async folderToAddTo(tenant_id: string, tree: DriveTree, id: string): Promise<DriveItem> {
    const folder = await this.visible(tenant_id, tree, id);
    this.assertFolder(folder);
    this.assertCan(folder.can_add && allows(tree.levelIn(folder.drive_id), 'edit'));
    return folder;
  }

  private assertFolder(item: DriveItem): void {
    if (!item.is_folder) throw new BadRequestException('هذا ملف وليس مجلداً');
  }

  private assertCan(can: boolean): void {
    if (!can) throw new ForbiddenException('ليس لديك صلاحية لهذا الإجراء هنا');
  }

  private view(item: DriveItem, tree: DriveTree, user: SessionUser): DriveItemView {
    const level: DriveLevel | null = tree.levelOf(item);
    // The Drive itself and what others shared have no folder that they could leave.
    const isInside = Boolean(item.parent_id);
    const form = EXPORTS[item.mime_type];
    return {
      id: item.id, name: item.name, mime_type: item.mime_type, is_folder: item.is_folder, size: item.size, modified_at: item.modified_at,
      can_open: !item.is_folder && (!isOfGoogle(item) || Boolean(form)),
      can_add: item.is_folder && item.can_add && allows(tree.levelIn(item.drive_id), 'edit'),
      can_rename: isInside && item.can_edit && allows(level, 'edit'),
      can_replace: !item.is_folder && !isOfGoogle(item) && item.can_edit && allows(level, 'edit'),
      can_move: isInside && item.can_edit && allows(level, 'manage'),
      can_delete: isInside && item.can_trash && allows(level, 'manage'),
      export_as: form?.extension ?? null,
      ...(isAdmin(user) ? { has_own_access: item.is_folder && tree.decidingFolder(item.drive_id)?.drive_id === item.drive_id, web_link: item.web_link } : {}),
    };
  }

  private async atGoogle<R>(tenant_id: string, work: (connection: DriveConnection, access: string) => Promise<R>): Promise<R> {
    const connection = await this.connections.findOne({ where: { tenant_id } });
    if (!connection || !this.google.isConfigured) throw new ServiceUnavailableException('Google Drive غير مربوط بالنظام');
    try {
      return await this.sync.withAccess(connection, (access) => work(connection, access));
    } catch (error) {
      if (!(error instanceof GoogleError) || error instanceof HttpException) throw error;
      if (error.detail.includes('storageQuotaExceeded')) throw new ConflictException('مساحة Google Drive ممتلئة');
      if (error.kind === 'missing') throw new NotFoundException('لم يعد الملف موجوداً في Drive. حدّث الصفحة.');
      if (error.kind === 'refused') throw new ConflictException('رفض Google هذا الإجراء على هذا الملف');
      if (error.kind === 'access') throw new ConflictException('انتهى إذن النظام على Google Drive. يجب أن يجدد مدير النظام الربط.');
      throw new ServiceUnavailableException('لم يرد Google Drive. حاول مرة أخرى بعد قليل.');
    }
  }

  /** Shows the change at once, without waiting for the next round. */
  private async stored(tenant_id: string, user: SessionUser, file: GoogleFile, action: AuditLogAction, description: string): Promise<DriveItemView> {
    const connection = (await this.connections.findOne({ where: { tenant_id } }))!;
    // A round may have taken it over at the same moment; then it is known now.
    await this.sync.store(connection, [file]).catch(() => this.sync.store(connection, [file]));
    const item = (await this.items.findOne({ where: { tenant_id, drive_id: file.id } }))!;
    this.record(tenant_id, user, item.id, item.name, action, description);
    return this.view(item, await this.treeFor(tenant_id, user), user);
  }

  private record(tenant_id: string, user: SessionUser, entity_id: string, entity_name: string, action: AuditLogAction, description: string): void {
    void this.auditLog.log(tenant_id, { user_id: user.id, module: 'files', action, entity_type: 'drive_item', entity_id, entity_name, description });
  }
}
