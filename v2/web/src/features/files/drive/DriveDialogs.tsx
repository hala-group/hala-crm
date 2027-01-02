import { useEffect, useState } from 'react';
import { ChevronLeft, Download, Folder, Plus, Trash2 } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import {
  downloadDriveItem, getDriveAccess, getDriveItems, setDriveAccess, type DriveAccess, type DriveItem, type DriveLevel, type DriveListing,
} from '../../../core/api/drive.api';
import { getUsers, type TeamUser } from '../../../core/api/users.api';
import { DRIVE_LEVELS, downloadName, granteeOf, grantFor, previewType } from '../../../core/utils/drive';
import { Alert, Button, Modal, Select, TextField } from '../../../ui';

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Runs the work of a dialog, and keeps it open with the reason when it fails. */
function useWork(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ الإجراء. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** Asks for the name of a new folder, or for a new name. */
export function NameDialog({ title, initial, onSave, onClose }: {
  title: string; initial: string; onSave: (name: string) => Promise<unknown>; onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const { busy, error, run } = useWork(onClose);
  const isReady = Boolean(name.trim()) && name.trim() !== initial;
  return (
    <Modal open onClose={busy ? () => {} : onClose} title={title} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} disabled={busy || !isReady} onClick={() => void run(() => onSave(name.trim()))}>حفظ</Button>
      </>
    }>
      <form className="files-modal-stack" onSubmit={(event) => { event.preventDefault(); if (isReady && !busy) void run(() => onSave(name.trim())); }}>
        <TextField label="الاسم" value={name} maxLength={255} autoFocus onChange={(event) => setName(event.target.value)} />
        {error && <Alert tone="critical">{error}</Alert>}
      </form>
    </Modal>
  );
}

export function DeleteDialog({ item, onDelete, onClose }: { item: DriveItem; onDelete: () => Promise<unknown>; onClose: () => void }) {
  const { busy, error, run } = useWork(onClose);
  return (
    <Modal open onClose={busy ? () => {} : onClose} title={item.is_folder ? 'حذف المجلد' : 'حذف الملف'} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="destructive" icon={<Trash2 size={15} />} loading={busy} disabled={busy} onClick={() => void run(onDelete)}>حذف</Button>
      </>
    }>
      <div className="files-modal-stack">
        <p className="drive-dialog-text">
          سينتقل <strong><bdi>{item.name}</bdi></strong>{item.is_folder ? ' وكل ما بداخله' : ''} إلى سلة المهملات في Google Drive، ويمكن استرجاعه منها خلال 30 يوماً.
        </p>
        {error && <Alert tone="critical">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** Lets the user walk through the folders to the new place. */
export function MoveDialog({ item, startId, onMove, onClose }: {
  item: DriveItem; startId?: string; onMove: (folderId: string) => Promise<unknown>; onClose: () => void;
}) {
  const [folderId, setFolderId] = useState(startId);
  const [listing, setListing] = useState<DriveListing | null>(null);
  const [failure, setFailure] = useState('');
  const { busy, error, run } = useWork(onClose);

  useEffect(() => {
    let isCurrent = true;
    setListing(null);
    setFailure('');
    getDriveItems(folderId)
      .then((found) => isCurrent && setListing(found))
      .catch((err) => isCurrent && setFailure(apiErrorMessage(err, 'تعذر تحميل المجلدات.')));
    return () => { isCurrent = false; };
  }, [folderId]);

  const folders = listing?.items.filter(({ id, is_folder }) => is_folder && id !== item.id) ?? [];
  return (
    <Modal open onClose={busy ? () => {} : onClose} title="نقل إلى مجلد آخر" subtitle={item.name} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} disabled={busy || !folderId || folderId === startId || !listing?.folder?.can_add}
          onClick={() => void run(() => onMove(folderId!))}>نقل إلى هنا</Button>
      </>
    }>
      <div className="files-modal-stack">
        <DrivePath path={listing?.path ?? []} onOpen={setFolderId} />
        {(error || failure) && <Alert tone="critical">{error || failure}</Alert>}
        {!listing ? !failure && <div className="empty-box">جاري التحميل...</div> : folders.length === 0 ? (
          <div className="empty-box">لا توجد مجلدات هنا.</div>
        ) : (
          <ul className="drive-list drive-picker">
            {folders.map((folder) => (
              <li key={folder.id}>
                <button type="button" className="drive-pick" onClick={() => setFolderId(folder.id)}>
                  <Folder size={17} aria-hidden="true" /><bdi>{folder.name}</bdi><ChevronLeft size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function DrivePath({ path, onOpen }: { path: DriveListing['path']; onOpen: (id?: string) => void }) {
  return (
    <nav className="drive-path" aria-label="مسار المجلد">
      <button type="button" onClick={() => onOpen(undefined)} disabled={path.length === 0}>Google Drive</button>
      {path.map(({ id, name }, index) => (
        <span key={id}>
          <ChevronLeft size={14} aria-hidden="true" />
          <button type="button" disabled={index === path.length - 1} onClick={() => onOpen(id)}><bdi>{name}</bdi></button>
        </span>
      ))}
    </nav>
  );
}

/** Shows a PDF or picture. */
export function PreviewDialog({ item, onClose }: { item: DriveItem; onClose: () => void }) {
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState('');
  const type = previewType(item)!;

  useEffect(() => {
    let url = '';
    let isOpen = true;
    downloadDriveItem(item.id)
      .then((blob) => {
        if (!isOpen) return;
        url = URL.createObjectURL(new Blob([blob], { type }));
        setFile({ blob, url });
      })
      .catch(() => isOpen && setError('تعذر فتح الملف. حدّث الصفحة وحاول مرة أخرى.'));
    return () => {
      isOpen = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item.id, type]);

  return (
    <Modal open size="wide" onClose={onClose} title={item.name} footer={
      <>
        <Button variant="secondary" onClick={onClose}>إغلاق</Button>
        <Button variant="primary" icon={<Download size={15} />} disabled={!file} onClick={() => file && saveBlob(file.blob, downloadName(item))}>تنزيل</Button>
      </>
    }>
      {error ? <Alert tone="critical">{error}</Alert> : !file ? <div className="empty-box">جاري فتح الملف...</div> : type === 'application/pdf'
        ? <iframe className="drive-preview" src={file.url} title={item.name} />
        : <img className="drive-preview-image" src={file.url} alt={item.name} />}
    </Modal>
  );
}

const ROLES = [
  { value: 'role:sales_supervisor', label: 'كل مشرفي المبيعات' },
  { value: 'role:sales_rep', label: 'كل موظفي المبيعات' },
  { value: 'role:tech_support', label: 'كل الدعم الفني' },
];

/** For administrators: who may do what in a folder. */
export function AccessDialog({ folder, onSaved, onClose }: { folder: DriveItem; onSaved: () => void; onClose: () => void }) {
  const [access, setAccess] = useState<DriveAccess | null>(null);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [failure, setFailure] = useState('');
  const { busy, error, run } = useWork(() => { onSaved(); onClose(); });

  useEffect(() => {
    Promise.all([getDriveAccess(folder.id), getUsers()])
      .then(([found, team]) => {
        setAccess(found);
        setUsers(team.filter(({ role }) => role !== 'admin'));
      })
      .catch((err) => setFailure(apiErrorMessage(err, 'تعذر تحميل الصلاحيات.')));
  }, [folder.id]);

  const options = [...ROLES, ...users.map(({ id, name, is_active }) => ({ value: `user:${id}`, label: is_active ? name : `${name} (موقوف)` }))];
  const grants = access?.grants ?? [];
  const taken = new Set(grants.map(granteeOf));
  const free = options.filter(({ value }) => !taken.has(value));
  const change = (next: DriveAccess['grants']) => setAccess((current) => current && { ...current, grants: next });
  const isOwn = access && !access.is_inherited;

  return (
    <Modal open onClose={busy ? () => {} : onClose} title="صلاحيات المجلد" subtitle={folder.name} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} disabled={busy || !access}
          onClick={() => void run(() => setDriveAccess(folder.id, { is_inherited: access!.is_inherited, grants: isOwn ? grants : [] }))}>حفظ الصلاحيات</Button>
      </>
    }>
      <div className="files-modal-stack">
        {(error || failure) && <Alert tone="critical">{error || failure}</Alert>}
        {!access ? !failure && <div className="empty-box">جاري التحميل...</div> : (
          <>
            <div className="segmented-tabs" role="group" aria-label="مصدر الصلاحيات">
              <button type="button" aria-pressed={access.is_inherited} className={`segmented-tab ${access.is_inherited ? 'active' : ''}`}
                onClick={() => setAccess({ ...access, is_inherited: true })}>مثل المجلد الأعلى</button>
              <button type="button" aria-pressed={!access.is_inherited} className={`segmented-tab ${isOwn ? 'active' : ''}`}
                onClick={() => setAccess({ ...access, is_inherited: false })}>صلاحيات خاصة</button>
            </div>
            {access.is_inherited ? (
              <p className="drive-dialog-text">
                {access.from && access.from.id !== folder.id ? <>يأخذ هذا المجلد صلاحيات «<bdi>{access.from.name}</bdi>».</> : 'يأخذ هذا المجلد صلاحيات المجلد الذي فوقه. إن لم تكن له صلاحيات، يراه المدير فقط.'}
              </p>
            ) : (
              <>
                {grants.length === 0 && <p className="drive-dialog-text">لا يرى هذا المجلد الآن إلا المدير.</p>}
                {grants.map((grant, index) => {
                  const grantee = granteeOf(grant);
                  return (
                    <div key={grantee} className="drive-grant">
                      <Select ariaLabel="الموظف أو الدور" searchable value={grantee}
                        options={options.some(({ value }) => value === grantee)
                          ? options.filter(({ value }) => value === grantee || !taken.has(value))
                          : [{ value: grantee, label: 'موظف محذوف' }, ...free]}
                        onChange={(value) => change(grants.map((other, at) => (at === index ? grantFor(value, other.level) : other)))} />
                      <Select ariaLabel="الصلاحية" value={grant.level} options={DRIVE_LEVELS}
                        onChange={(value) => change(grants.map((other, at) => (at === index ? { ...other, level: value as DriveLevel } : other)))} />
                      <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label="إزالة" onClick={() => change(grants.filter((_, at) => at !== index))} />
                    </div>
                  );
                })}
                <div>
                  <Button size="sm" variant="secondary" icon={<Plus size={15} />} disabled={free.length === 0}
                    onClick={() => change([...grants, grantFor(free[0].value, 'view')])}>إضافة موظف أو دور</Button>
                </div>
              </>
            )}
            <ul className="drive-level-hints">
              {DRIVE_LEVELS.map(({ value, label, hint }) => <li key={value}><strong>{label}:</strong> {hint}</li>)}
              <li>تسري على المجلدات الفرعية، إلا ما له صلاحيات خاصة. لا تغيّر المشاركة في Google نفسه.</li>
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}
