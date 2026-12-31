import { Compass, LayoutDashboard } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../../ui';

export function NotFoundPage() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '36px 16px',
        minHeight: '62vh',
      }}
    >
      <div
        className="stripe-module"
        style={{
          maxWidth: 440,
          width: '100%',
          textAlign: 'center',
          padding: '36px 28px',
        }}
      >
        <div
          style={{
            width: 68,
            height: 68,
            borderRadius: 18,
            margin: '0 auto 18px',
            backgroundColor: 'var(--stripe-brand-soft)',
            color: 'var(--stripe-brand)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Compass size={34} strokeWidth={1.75} aria-hidden="true" />
        </div>

        <div
          dir="ltr"
          style={{
            fontSize: 28,
            fontWeight: 800,
            color: 'var(--stripe-brand)',
            letterSpacing: '0.04em',
            marginBottom: 6,
          }}
        >
          404
        </div>
        <h1
          style={{
            margin: '0 0 8px',
            fontSize: 20,
            fontWeight: 700,
            color: 'var(--brand-navy)',
          }}
        >
          الصفحة غير موجودة
        </h1>
        <p
          style={{
            margin: '0 0 24px',
            fontSize: 13.5,
            lineHeight: 1.65,
            color: 'var(--stripe-ink-muted)',
          }}
        >
          عذراً، الرابط أو الصفحة التي تحاول الوصول إليها غير متوفرة حالياً، أو ربما تم
          نقلها أو حذفها.
        </p>

        <Link to="/" style={{ textDecoration: 'none', display: 'block', marginBottom: 20 }}>
          <Button variant="primary" fullWidth icon={<LayoutDashboard size={16} />}>
            العودة للوحة التحكم
          </Button>
        </Link>

        <div
          style={{
            paddingTop: 18,
            borderTop: '1px solid var(--stripe-keyline)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--stripe-ink-muted)' }}>
            روابط سريعة:
          </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            <Link
              to="/orders"
              className="stripe-btn stripe-btn-secondary"
              style={{ height: 34, justifyContent: 'center', fontSize: 12.5, textDecoration: 'none' }}
            >
              الطلبات
            </Link>
            <Link
              to="/leads"
              className="stripe-btn stripe-btn-secondary"
              style={{ height: 34, justifyContent: 'center', fontSize: 12.5, textDecoration: 'none' }}
            >
              العملاء
            </Link>
            <Link
              to="/inbox"
              className="stripe-btn stripe-btn-secondary"
              style={{ height: 34, justifyContent: 'center', fontSize: 12.5, textDecoration: 'none' }}
            >
              المحادثات
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
