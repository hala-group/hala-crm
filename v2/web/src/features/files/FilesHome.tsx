import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getDriveStatus, type DriveStatus } from '../../core/api/drive.api';
import { useAuth } from '../../core/context/AuthContext';
import { DriveBrowser } from './drive/DriveBrowser';
import { DriveCard } from './drive/DriveCard';
import { FilesPage } from './FilesPage';

const REFRESH_MS = 15_000;

/** The file manager: the files kept in the system and, when the company uses it, Google Drive. */
export function FilesHome() {
  const { user } = useAuth();
  const isAdmin = user?.role?.toLowerCase() === 'admin';
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<DriveStatus | null>(null);

  const load = useCallback(async () => setStatus(await getDriveStatus()), []);
  useEffect(() => {
    // Without an answer, the own files still open.
    load().catch(() => undefined);
    const timer = window.setInterval(() => void load().catch(() => undefined), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const hasDrive = Boolean(status && (status.connection || (isAdmin && status.is_available)));
  const isDrive = params.get('source') === 'drive';
  if (isDrive && !status) return <div className="empty-box">جاري التحميل...</div>;
  if (!hasDrive) return <FilesPage />;

  return (
    <div className="files-page" dir="rtl">
      <div className="segmented-tabs drive-sources" role="group" aria-label="مكان الملفات">
        <button type="button" aria-pressed={!isDrive} className={`segmented-tab ${isDrive ? '' : 'active'}`} onClick={() => setParams({})}>ملفات النظام</button>
        <button type="button" aria-pressed={isDrive} className={`segmented-tab ${isDrive ? 'active' : ''}`} onClick={() => setParams({ source: 'drive' })}>Google Drive</button>
      </div>
      {isDrive ? (
        <>
          {isAdmin && <DriveCard status={status!} onChanged={load} />}
          {status!.connection && (
            <DriveBrowser status={status!} isAdmin={isAdmin} folderId={params.get('folder') ?? undefined}
              onOpenFolder={(id) => setParams({ source: 'drive', ...(id ? { folder: id } : {}) })} />
          )}
        </>
      ) : <FilesPage />}
    </div>
  );
}
