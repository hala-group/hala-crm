import { useState, useMemo, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { loginRequest } from '../../core/api/auth.api';
import { ApiError } from '../../core/api/client';
import { useAuth } from '../../core/context/AuthContext';
import { getDeviceDetails } from '../../core/utils/device-info';
import { Alert, Button, TextField } from '../../ui';

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { loginSuccess } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);

  const deviceInfo = useMemo(() => getDeviceDetails(), []);

  const shiftEndedMessage = useMemo(() => {
    if (searchParams.get('reason') === 'shift_ended') {
      const raw = searchParams.get('message');
      return raw
        ? decodeURIComponent(raw)
        : 'انتهت ساعات العمل الرسمية. تم تسجيل الخروج تلقائياً.';
    }
    return null;
  }, [searchParams]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || password.length < 6) return;

    setIsLoading(true);
    setError(null);

    try {
      const response = await loginRequest({
        email: email.trim(),
        password,
        device_id: deviceInfo.device_id,
        device_name: deviceInfo.device_name,
        browser: deviceInfo.browser,
        os: deviceInfo.os,
      });

      if (response.status === 'pending') {
        setPendingMessage(
          response.message ||
            'تم إرسال طلب اعتماد هذا الجهاز إلى مدير النظام. انتظر الموافقة ثم أعد المحاولة.'
        );
      } else if (response.status === 'rejected') {
        setPendingMessage(null);
        setError(
          response.message || 'تم رفض اعتماد هذا الجهاز من قِبل مدير النظام.'
        );
      } else if (response.access_token && response.user) {
        setPendingMessage(null);
        loginSuccess(response.access_token, response.user);
        navigate('/', { replace: true });
      } else {
        setError('استجابة غير متوقعة من الخادم.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      } else if (err instanceof ApiError && err.status === 429) {
        setError('محاولات كثيرة. انتظر دقيقة ثم حاول مرة أخرى.');
      } else {
        setError('تعذّر الاتصال بالخادم. حاول مرة أخرى.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const canSubmit = email.trim().length > 0 && password.length >= 6 && !isLoading;

  return (
    <main className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <img src="/logo.webp" alt="Hala CRM" className="login-brand-logo" />
        </div>

        <h1 className="login-heading">تسجيل الدخول</h1>
        <p className="login-subtitle">أدخل بيانات حسابك للمتابعة</p>

        <form className="login-form" onSubmit={handleSubmit} noValidate>
          {shiftEndedMessage && (
            <Alert tone="warning" title="انتهاء الدوام">
              {shiftEndedMessage}
            </Alert>
          )}

          {error && <Alert tone="critical">{error}</Alert>}

          {pendingMessage && (
            <Alert tone="warning" title="بانتظار اعتماد الجهاز">
              <div>{pendingMessage}</div>
              <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>
                الجهاز: {deviceInfo.device_name}
              </div>
            </Alert>
          )}

          <TextField
            label="البريد الإلكتروني"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <TextField
            label="كلمة المرور"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            suffixAction={
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: 'inherit',
                  display: 'inline-flex',
                  cursor: 'pointer',
                  padding: 2,
                }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            }
          />

          <Button
            htmlType="submit"
            variant="primary"
            size="lg"
            fullWidth
            loading={isLoading}
            disabled={!canSubmit}
            icon={pendingMessage ? <RefreshCw size={15} /> : undefined}
            style={{ marginTop: 4 }}
          >
            {isLoading
              ? 'جاري التحقق...'
              : pendingMessage
                ? 'التحقق من الاعتماد والدخول'
                : 'تسجيل الدخول'}
          </Button>
        </form>
      </div>

      <p className="login-footer">Hala CRM</p>
    </main>
  );
}
