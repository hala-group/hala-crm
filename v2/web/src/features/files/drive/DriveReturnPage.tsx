import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiErrorMessage } from '../../../core/api/client';
import { finishDrive } from '../../../core/api/drive.api';
import { readGoogleReturn } from '../../../core/utils/google-calendar';
import { Alert, Button, PageModule } from '../../../ui';

/** Google sends the administrator here after the consent page. */
export function DriveReturnPage() {
  const { search } = useLocation();
  const navigate = useNavigate();
  const [result, setResult] = useState<{ isDone: boolean; text: string } | null>(null);
  const hasStarted = useRef(false);

  useEffect(() => {
    // Google accepts a code only once.
    if (hasStarted.current) return;
    hasStarted.current = true;
    // The code does not stay in the address or the history of the browser.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    const answer = readGoogleReturn(search);
    if ('error' in answer) return setResult({ isDone: false, text: answer.error });
    finishDrive(answer.code, answer.state)
      .then(({ connection }) => setResult({
        isDone: true, text: `تم ربط ${connection?.google_email ?? 'الحساب'}. تظهر الملفات بالتدريج، ولا يراها الموظفون قبل أن تحدد صلاحيات المجلدات.`,
      }))
      .catch((err) => setResult({ isDone: false, text: apiErrorMessage(err, 'لم يكتمل الربط مع Google. حاول مرة أخرى بعد قليل.') }));
  }, [search]);

  return (
    <PageModule title="ربط Google Drive" subtitle="ملفات الشركة">
      {result ? <Alert tone={result.isDone ? 'positive' : 'critical'}>{result.text}</Alert> : <div className="empty-box">جاري الربط...</div>}
      {result && (
        <div className="calendar-card-actions" style={{ marginTop: 14 }}>
          <Button variant="primary" onClick={() => navigate('/files?source=drive')}>ملفات Drive</Button>
        </div>
      )}
    </PageModule>
  );
}
