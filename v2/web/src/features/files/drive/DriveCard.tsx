import { useState } from 'react';
import { HardDrive } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import { disconnectDrive, startDrive, type DriveStatus } from '../../../core/api/drive.api';
import { driveStatus } from '../../../core/utils/drive';
import { formatArabicDateTime } from '../../../core/utils/format';
import { Alert, Badge, Button } from '../../../ui';

/** For administrators: connects the Google account of the company. */
export function DriveCard({ status, onChanged }: { status: DriveStatus; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { connection } = status;
  const state = connection && driveStatus(connection);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ الإجراء. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
      setIsAsking(false);
    }
  };
  const connect = () => run(async () => window.location.assign((await startDrive()).url));
  const disconnect = () => run(async () => {
    const { is_revoked } = await disconnectDrive();
    if (!is_revoked) setNotice('تم الفصل، لكن Google لم يؤكد سحب الإذن. احذف النظام من «التطبيقات المرتبطة» في إعدادات حساب Google.');
    await onChanged();
  });

  return (
    <section className="calendar-card" aria-label="ربط Google Drive">
      <div className="calendar-card-head">
        <div className="settings-integration-icon"><HardDrive size={17} aria-hidden="true" /></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="settings-wa-name">Google Drive</div>
          {connection?.google_email && <div className="domain-muted"><bdi>{connection.google_email}</bdi></div>}
        </div>
        {state && <Badge tone={state.tone}>{state.label}</Badge>}
      </div>
      {error && <Alert tone="critical">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {state?.hint && <Alert tone="warning">{state.hint}</Alert>}
      {!connection && (
        <p className="domain-muted">
          اربط حساب Google واحداً للشركة. يصل النظام إلى كل ملفاته، وأي تغيير هنا أو في Drive يظهر في الجهتين. لا يرى الموظفون أي مجلد قبل أن تعطيهم صلاحية عليه.
          {' '}قد يعرض Google تحذير «لم يتم التحقق من التطبيق»: اختر «خيارات متقدمة» ثم تابع.
        </p>
      )}
      {connection?.synced_at && <p className="domain-muted">آخر تحديث: {formatArabicDateTime(connection.synced_at)}</p>}
      {isAsking ? (
        <>
          <p className="domain-muted">ستختفي ملفات Drive من النظام عند كل الموظفين، وتبقى في Google كما هي. صلاحيات المجلدات تعود إذا ربطت الحساب نفسه من جديد.</p>
          <div className="calendar-card-actions">
            <Button variant="destructive" size="sm" loading={busy} disabled={busy} onClick={() => void disconnect()}>فصل الحساب</Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setIsAsking(false)}>تراجع</Button>
          </div>
        </>
      ) : (
        <div className="calendar-card-actions">
          {(!connection || connection.problem === 'access') && status.is_available && (
            <Button variant="primary" size="sm" loading={busy} disabled={busy} onClick={() => void connect()}>
              {connection ? 'تجديد الربط' : 'ربط Google Drive'}
            </Button>
          )}
          {connection && <Button variant="secondary" size="sm" disabled={busy} onClick={() => setIsAsking(true)}>فصل الحساب</Button>}
        </div>
      )}
    </section>
  );
}
