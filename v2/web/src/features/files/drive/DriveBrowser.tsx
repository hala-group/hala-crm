import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download, Edit3, ExternalLink, File, FileSpreadsheet, FileText, Folder, FolderInput, FolderPlus, Image as ImageIcon, MoreHorizontal, ShieldCheck,
  Trash2, Upload, UploadCloud,
} from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import {
  changeDriveItem, createDriveFolder, deleteDriveItem, downloadDriveItem, getDriveItems, replaceDriveFile, uploadToDrive,
  type DriveItem, type DriveListing, type DriveStatus,
} from '../../../core/api/drive.api';
import { formatFileSize } from '../../../core/api/files.api';
import { downloadName, driveKind, driveStatus, previewType } from '../../../core/utils/drive';
import { formatArabicDateTime } from '../../../core/utils/format';
import { ActionMenu, Alert, Badge, Button, PageModule, SearchField, type ActionMenuItem } from '../../../ui';
import { UploadFilesModal } from '../components/FileModals';
import { AccessDialog, DeleteDialog, DrivePath, MoveDialog, NameDialog, PreviewDialog, saveBlob } from './DriveDialogs';

const REFRESH_MS = 15_000;
const SEARCH_DELAY_MS = 300;
const ICONS = { folder: Folder, excel: FileSpreadsheet, pdf: FileText, image: ImageIcon, other: File };

type Dialog = { kind: 'folder' | 'upload' } | { kind: 'rename' | 'move' | 'delete' | 'preview' | 'access'; item: DriveItem };

/** The files at Google, as far as the user may see them. */
export function DriveBrowser({ status, isAdmin, folderId, onOpenFolder }: {
  status: DriveStatus; isAdmin: boolean; folderId?: string; onOpenFolder: (id?: string) => void;
}) {
  const [listing, setListing] = useState<DriveListing | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<DriveItem | null>(null);
  const request = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const own = ++request.current;
    const found = await getDriveItems(query ? undefined : folderId, query || undefined);
    // An answer that comes late does not take the place of a newer one.
    if (own === request.current) setListing(found);
  }, [folderId, query]);

  useEffect(() => {
    setListing(null);
    setError('');
    load().catch((err) => setError(apiErrorMessage(err, 'تعذر تحميل الملفات.')));
    const timer = window.setInterval(() => void load().catch(() => undefined), REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      request.current += 1;
    };
  }, [load]);

  const run = async (id: string, work: () => Promise<unknown>) => {
    setBusyId(id);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ الإجراء. حاول مرة أخرى.'));
    } finally {
      setBusyId(null);
    }
  };
  const reload = () => load().catch(() => undefined);
  const openFolder = (id?: string) => {
    setSearch('');
    setQuery('');
    onOpenFolder(id);
  };
  const download = (item: DriveItem) => run(item.id, async () => saveBlob(await downloadDriveItem(item.id), downloadName(item)));
  const open = (item: DriveItem) => {
    if (item.is_folder) openFolder(item.id);
    else if (item.can_open && previewType(item)) setDialog({ kind: 'preview', item });
    else if (item.can_open) void download(item);
    else if (item.web_link) window.open(item.web_link, '_blank', 'noopener');
  };
  const upload = async (files: File[]): Promise<boolean> => {
    setIsUploading(true);
    setError('');
    try {
      await uploadToDrive(listing!.folder!.id, files);
      setDialog(null);
      return true;
    } catch (err) {
      setError(apiErrorMessage(err, 'لم يكتمل الرفع. راجع القائمة قبل أن تعيد المحاولة.'));
      setDialog(null);
      return false;
    } finally {
      setIsUploading(false);
      void reload();
    }
  };
  const replace = (file: File) => {
    const item = replaceTarget.current!;
    void run(item.id, async () => {
      await replaceDriveFile(item, file);
      await reload();
    });
  };

  const menuOf = (item: DriveItem): ActionMenuItem[] => {
    const entry = (isShown: boolean | undefined, id: string, label: string, icon: ActionMenuItem['icon'], onSelect: () => void, danger = false) =>
      (isShown ? [{ id, label, icon, onSelect, danger }] : []);
    return [
      ...entry(item.can_open, 'download', item.export_as ? `تنزيل بصيغة ${item.export_as.toUpperCase()}` : 'تنزيل', <Download size={15} />, () => void download(item)),
      ...entry(item.can_replace, 'replace', 'رفع نسخة جديدة', <Upload size={15} />, () => { replaceTarget.current = item; replaceInput.current?.click(); }),
      ...entry(item.can_rename, 'rename', 'إعادة التسمية', <Edit3 size={15} />, () => setDialog({ kind: 'rename', item })),
      ...entry(item.can_move, 'move', 'نقل', <FolderInput size={15} />, () => setDialog({ kind: 'move', item })),
      ...entry(isAdmin && item.is_folder, 'access', 'الصلاحيات', <ShieldCheck size={15} />, () => setDialog({ kind: 'access', item })),
      ...entry(Boolean(item.web_link), 'google', 'فتح في Google Drive', <ExternalLink size={15} />, () => window.open(item.web_link!, '_blank', 'noopener')),
      ...entry(item.can_delete, 'delete', 'حذف', <Trash2 size={15} />, () => setDialog({ kind: 'delete', item }), true),
    ];
  };

  const folder = listing?.folder ?? null;
  const state = driveStatus(status.connection!);
  const emptyText = query ? 'لا توجد نتائج بهذا الاسم.' : folder ? 'هذا المجلد فارغ.'
    : isAdmin ? 'لم تظهر ملفات بعد.' : 'لم يُعطك المدير صلاحية على أي مجلد بعد.';

  return (
    <>
      {!isAdmin && state.hint && <Alert tone="warning">{state.hint}</Alert>}
      {error && <Alert tone="critical">{error}</Alert>}
      <PageModule noPadding>
        <div className="drive-bar">
          <DrivePath path={query ? [] : listing?.path ?? []} onOpen={openFolder} />
          <div className="drive-bar-actions">
            <div className="drive-search"><SearchField value={search} onChange={setSearch} placeholder="بحث في كل المجلدات..." /></div>
            {isAdmin && folder && !query && (
              <Button size="sm" variant="secondary" icon={<ShieldCheck size={15} />} onClick={() => setDialog({ kind: 'access', item: folder })}>الصلاحيات</Button>
            )}
            {folder?.can_add && !query && (
              <>
                <Button size="sm" variant="secondary" icon={<FolderPlus size={15} />} onClick={() => setDialog({ kind: 'folder' })}>مجلد جديد</Button>
                <Button size="sm" variant="primary" icon={<UploadCloud size={15} />} onClick={() => setDialog({ kind: 'upload' })}>رفع ملفات</Button>
              </>
            )}
          </div>
        </div>
        {!listing ? !error && <div className="empty-box">جاري التحميل...</div> : listing.items.length === 0 ? (
          <div className="empty-box">{emptyText}</div>
        ) : (
          <ul className="drive-list">
            {listing.items.map((item) => {
              const kind = driveKind(item);
              const Icon = ICONS[kind];
              const menu = menuOf(item);
              return (
                <li key={item.id} className="drive-row" aria-busy={busyId === item.id}>
                  <button type="button" className="drive-open" disabled={busyId === item.id} onClick={() => open(item)}>
                    <span className={`file-kind-badge is-${kind}`} aria-hidden="true"><Icon size={18} /></span>
                    <span className="drive-name">
                      <bdi>{item.name}</bdi>
                      <span className="drive-meta">
                        {item.size !== null && <span dir="ltr">{formatFileSize(item.size)}</span>}
                        {item.modified_at && !item.is_folder && <span>{formatArabicDateTime(item.modified_at)}</span>}
                        {busyId === item.id && <span>جاري التنفيذ...</span>}
                      </span>
                    </span>
                  </button>
                  {item.has_own_access && <Badge tone="neutral" dot={false} icon={<ShieldCheck size={12} />}>صلاحيات خاصة</Badge>}
                  {menu.length > 0 && <ActionMenu iconOnly size="sm" icon={<MoreHorizontal size={16} />} ariaLabel={`خيارات: ${item.name}`} items={menu} />}
                </li>
              );
            })}
          </ul>
        )}
        {listing?.is_cut && <p className="drive-cut">تظهر أول 1000 نتيجة فقط. استخدم البحث للوصول إلى الباقي.</p>}
      </PageModule>

      <input ref={replaceInput} type="file" hidden onChange={(event) => {
        const [file] = event.target.files ?? [];
        event.target.value = '';
        if (file) replace(file);
      }} />
      <UploadFilesModal open={dialog?.kind === 'upload'} onClose={() => setDialog(null)} isAdmin={false} usersSummary={[]} isUploading={isUploading} onUpload={upload} />
      {dialog?.kind === 'folder' && folder && (
        <NameDialog title="مجلد جديد" initial="" onClose={() => setDialog(null)} onSave={async (name) => { await createDriveFolder(folder.id, name); await reload(); }} />
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog title="إعادة التسمية" initial={dialog.item.name} onClose={() => setDialog(null)}
          onSave={async (name) => { await changeDriveItem(dialog.item.id, { name }); await reload(); }} />
      )}
      {dialog?.kind === 'move' && (
        <MoveDialog item={dialog.item} startId={folder?.id} onClose={() => setDialog(null)}
          onMove={async (parent_id) => { await changeDriveItem(dialog.item.id, { parent_id }); await reload(); }} />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteDialog item={dialog.item} onClose={() => setDialog(null)} onDelete={async () => { await deleteDriveItem(dialog.item.id); await reload(); }} />
      )}
      {dialog?.kind === 'preview' && <PreviewDialog item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'access' && <AccessDialog folder={dialog.item} onClose={() => setDialog(null)} onSaved={() => void reload()} />}
    </>
  );
}
