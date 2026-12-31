import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiErrorMessage } from '../../core/api/client';
import { finishGoogleCalendar } from '../../core/api/google-calendar.api';
import { readGoogleReturn } from '../../core/utils/google-calendar';
import { Alert, Button, PageModule } from '../../ui';

/** Google sends the user here after the consent page. */
export function GoogleReturnPage() {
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
    finishGoogleCalendar(answer.code, answer.state)
      .then(({ connection }) => setResult({
        isDone: true, text: `تم ربط ${connection?.google_email ?? 'حسابك'}. تظهر مواعيد متابعتك خلال دقيقة في تقويم «متابعات Hala».`,
      }))
      .catch((err) => setResult({ isDone: false, text: apiErrorMessage(err, 'لم يكتمل الربط مع جوجل. حاول مرة أخرى بعد قليل.') }));
  }, [search]);

  return (
    <PageModule title="ربط تقويم جوجل" subtitle="مواعيد متابعة العملاء المحتملين">
      {result ? <Alert tone={result.isDone ? 'positive' : 'critical'}>{result.text}</Alert> : <div className="empty-box">جاري الربط...</div>}
      {result && (
        <div className="calendar-card-actions" style={{ marginTop: 14 }}>
          <Button variant="primary" onClick={() => navigate('/leads')}>العملاء المحتملون</Button>
          {!result.isDone && <span className="domain-muted">لإعادة المحاولة: اضغط اسمك في القائمة الجانبية، ثم «الملف الشخصي».</span>}
        </div>
      )}
    </PageModule>
  );
}
