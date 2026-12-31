import { useCallback, useEffect, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import {
  disconnectGoogleCalendar, getGoogleCalendar, startGoogleCalendar, type GoogleCalendarStatus,
} from '../../core/api/google-calendar.api';
import { formatArabicDateTime } from '../../core/utils/format';
import { calendarStatus } from '../../core/utils/google-calendar';
import { Alert, Badge, Button } from '../../ui';

const REFRESH_MS = 10_000;

/** Connects the follow-ups and tasks of the signed-in employee to their own Google Calendar. */
export function GoogleCalendarCard() {
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => setStatus(await getGoogleCalendar()), []);
  useEffect(() => {
    load().catch((err) => setError(apiErrorMessage(err, 'تعذر تحميل حالة تقويم جوجل.')));
    const timer = window.setInterval(() => void load().catch(() => undefined), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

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
  const connect = () => run(async () => window.location.assign((await startGoogleCalendar()).url));
  const disconnect = () => run(async () => {
    const { calendar_removed } = await disconnectGoogleCalendar();
    await load();
    setNotice(calendar_removed
      ? 'تم الفصل وحذف تقويمي النظام من حسابك في جوجل.'
      : 'تم الفصل، لكن جوجل لم يسمح بحذف التقويمين. احذف «متابعات Hala» و«مهام Hala» من تقويم جوجل بنفسك.');
  });

  if (!status) return error ? <Alert tone="critical">{error}</Alert> : null;
  const { connection } = status;
  // Without the keys of a Google project, there is nothing that an employee could do here.
  if (!status.is_available && !connection) return null;
  const state = connection && calendarStatus(connection);

  return (
    <section className="calendar-card" aria-label="تقويم جوجل">
      <div className="calendar-card-head">
        <div className="settings-integration-icon"><CalendarCheck size={17} aria-hidden="true" /></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="settings-wa-name">تقويم جوجل</div>
          {connection && <div className="domain-muted"><bdi>{connection.google_email}</bdi></div>}
        </div>
        {state && <Badge tone={state.tone}>{state.label}</Badge>}
      </div>
      {error && <Alert tone="critical">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {state?.hint && <Alert tone="warning">{state.hint}</Alert>}
      {!connection && (
        <p className="domain-muted">يُضاف إلى حسابك تقويمان: «متابعات Hala» لمواعيد المتابعة، و«مهام Hala» للمهام. ما تكتبه في «مهام Hala» يظهر هنا كمهمة. لا يرى النظام تقاويمك الأخرى.</p>
      )}
      {connection?.synced_at && (
        <p className="domain-muted">آخر تحديث: {formatArabicDateTime(connection.synced_at)}. لتضيف مهمة من جوجل اختر لها تقويم «مهام Hala». المتابعات تتعدل من النظام فقط.</p>
      )}
      {isAsking ? (
        <>
          <p className="domain-muted">سيُحذف تقويما «متابعات Hala» و«مهام Hala» من حسابك في جوجل. المتابعات والمهام تبقى في النظام كما هي.</p>
          <div className="calendar-card-actions">
            <Button variant="destructive" size="sm" loading={busy} disabled={busy} onClick={() => void disconnect()}>فصل وحذف التقويمين</Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => setIsAsking(false)}>تراجع</Button>
          </div>
        </>
      ) : (
        <div className="calendar-card-actions">
          {(!connection || connection.problem === 'access') && status.is_available && (
            <Button variant="primary" size="sm" loading={busy} disabled={busy} onClick={() => void connect()}>
              {connection ? 'تجديد الربط' : 'ربط حساب جوجل'}
            </Button>
          )}
          {connection && <Button variant="secondary" size="sm" disabled={busy} onClick={() => setIsAsking(true)}>فصل الحساب</Button>}
        </div>
      )}
    </section>
  );
}
