import { useState } from 'react';
import { HardDrive } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import { disconnectDrive, startDrive, stopDriveContacts, type DriveStatus } from '../../../core/api/drive.api';
import { contactsStatus, driveStatus } from '../../../core/utils/drive';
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
  const contacts = contactsStatus(connection?.contacts);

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
  /** Asks for the contacts again when they are on, because Google gives only what the last request named. */
  const connect = (withContacts = Boolean(connection?.contacts)) => run(async () => window.location.assign((await startDrive(withContacts)).url));
  const stopContacts = () => run(async () => {
    await stopDriveContacts();
    setNotice('توقفت إضافة العملاء. جهات الاتصال الموجودة في Google بقيت كما هي.');
    await onChanged();
  });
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
      {connection && !isAsking && (
        <div className="drive-contacts">
          <div className="calendar-card-head">
            <strong>العملاء في جهات اتصال Google</strong>
            <Badge tone={contacts.tone}>{contacts.label}</Badge>
          </div>
          {contacts.hint && <Alert tone="warning">{contacts.hint}</Alert>}
          <p className="domain-muted">
            {connection.contacts
              ? 'كل عميل جديد أو تعديل يصل إلى جهات اتصال هذا الحساب، وعليه Label باسم المجال.'
              : 'يضيف النظام كل العملاء إلى جهات اتصال هذا الحساب، وعلى كل عميل Label باسم المجال. الرقم الموجود من قبل لا يتكرر. سيطلب Google إذن جهات الاتصال.'}
            {connection.contacts?.synced_at && ` آخر تحديث: ${formatArabicDateTime(connection.contacts.synced_at)}`}
          </p>
          <div className="calendar-card-actions">
            {(!connection.contacts || connection.contacts.problem === 'access') && status.is_available && (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void connect(true)}>{connection.contacts ? 'تجديد الإذن' : 'تفعيل جهات الاتصال'}</Button>
            )}
            {connection.contacts && <Button variant="secondary" size="sm" disabled={busy} onClick={() => void stopContacts()}>إيقاف الإضافة</Button>}
          </div>
        </div>
      )}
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
