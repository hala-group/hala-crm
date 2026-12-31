import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { AuditLogItem } from '../../../core/api/settings.api';
import { formatArabicDateTime } from '../../../core/utils/format';
import {
  Badge,
  Button,
  Drawer,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../ui';
import {
  AUDIT_MODULE_LABELS,
  FIELD_LABELS_AR,
  getAuditActionMeta,
} from '../settings.constants';

const SENSITIVE_AUDIT_KEYS = new Set([
  'password',
  'password_hash',
  'access_token',
  'client_secret',
  'jwt_token',
  'webhook_verify_token',
  'device_key',
  'mac_address',
]);

function formatAuditValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'نعم' : 'لا';
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

export interface AuditDetailDrawerProps {
  log: AuditLogItem | null;
  onClose: () => void;
}

export function AuditDetailDrawer({ log, onClose }: AuditDetailDrawerProps) {
  const diffRows = useMemo(() => {
    if (!log) return [];
    const oldVals = log.old_values || {};
    const newVals = log.new_values || {};
    const keys = Array.from(new Set([...Object.keys(oldVals), ...Object.keys(newVals)]));
    return keys.map((key) => {
      const isSensitive = SENSITIVE_AUDIT_KEYS.has(key.toLowerCase());
      const before = isSensitive
        ? oldVals[key]
          ? '••••••••'
          : '—'
        : formatAuditValue(oldVals[key]);
      const after = isSensitive
        ? newVals[key]
          ? '••••••••'
          : '—'
        : formatAuditValue(newVals[key]);
      return {
        key,
        label: FIELD_LABELS_AR[key] || key,
        before,
        after,
        changed: before !== after,
      };
    });
  }, [log]);

  const actionMeta = log ? getAuditActionMeta(log.action) : null;
  const moduleLabel = log ? AUDIT_MODULE_LABELS[log.module] || log.module : '';
  const entityLower = (log?.entity_type || '').toLowerCase();
  const recordLink =
    log?.entity_id && entityLower === 'order'
      ? `/orders/${log.entity_id}`
      : entityLower === 'lead'
        ? '/leads'
        : null;

  return (
    <Drawer
      open={Boolean(log)}
      onClose={onClose}
      title="تفاصيل سجل النشاط"
      subtitle={log ? log.entity_name || log.entity_type : undefined}
      footer={
        <Button variant="secondary" onClick={onClose}>
          إغلاق
        </Button>
      }
    >
      {log && actionMeta && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="settings-audit-meta-grid">
            <div className="settings-audit-meta-item">
              <span className="settings-meta-k">العملية</span>
              <div>
                <Badge tone={actionMeta.tone} dot={false}>
                  {actionMeta.label}
                </Badge>
              </div>
            </div>
            <div className="settings-audit-meta-item">
              <span className="settings-meta-k">الوحدة</span>
              <span className="settings-meta-v">{moduleLabel}</span>
            </div>
            <div className="settings-audit-meta-item">
              <span className="settings-meta-k">المنفذ</span>
              <span className="settings-meta-v">{log.user?.name || 'النظام الآلي'}</span>
              {log.user?.email && (
                <div className="ltr" dir="ltr" style={{ fontSize: 11.5, color: 'var(--stripe-ink-muted)' }}>
                  {log.user.email}
                </div>
              )}
            </div>
            <div className="settings-audit-meta-item">
              <span className="settings-meta-k">التوقيت</span>
              <span className="settings-meta-v">{formatArabicDateTime(log.created_at)}</span>
            </div>
            <div className="settings-audit-meta-item">
              <span className="settings-meta-k">عنوان IP</span>
              <span className="settings-meta-v ltr tabular-nums" dir="ltr">
                {log.ip_address || '—'}
              </span>
            </div>
            <div className="settings-audit-meta-item">
              <span className="settings-meta-k">السجل</span>
              {recordLink ? (
                <Link to={recordLink} className="settings-inline-link" onClick={onClose}>
                  <bdi dir="auto">{log.entity_name || log.entity_id}</bdi>
                </Link>
              ) : (
                <code className="settings-meta-v ltr" dir="ltr">
                  {log.entity_name || log.entity_id || '—'}
                </code>
              )}
            </div>
          </div>

          {log.description && (
            <div className="settings-audit-desc-box">
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--stripe-ink-muted)', marginBottom: 4 }}>
                الوصف الكامل
              </div>
              <div style={{ fontSize: 13.5, color: 'var(--stripe-ink)', lineHeight: 1.65 }}>
                {log.description}
              </div>
            </div>
          )}

          <div>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
              مقارنة القيم (قبل وبعد التعديل)
            </div>
            {diffRows.length === 0 ? (
              <div
                style={{
                  padding: 18,
                  textAlign: 'center',
                  border: '1px solid var(--stripe-keyline)',
                  borderRadius: 'var(--radius-medium)',
                  color: 'var(--stripe-ink-muted)',
                  fontSize: 13,
                }}
              >
                لا توجد حقول تفصيلية مسجلة لهذه العملية.
              </div>
            ) : (
              <Table>
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>الحقل</TableHeaderCell>
                    <TableHeaderCell>القيمة السابقة</TableHeaderCell>
                    <TableHeaderCell>القيمة الجديدة</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {diffRows.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell style={{ fontWeight: 600 }}>{row.label}</TableCell>
                      <TableCell>
                        <span className={row.changed ? 'settings-diff-old' : ''} dir="auto">
                          {row.before}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className={row.changed ? 'settings-diff-new' : ''} dir="auto">
                          {row.after}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}
