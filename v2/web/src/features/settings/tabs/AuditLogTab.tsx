import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Download, RotateCcw, ShieldAlert } from 'lucide-react';
import type {
  AuditLogItem,
  AuditLogPaginationMeta,
  AuditLogSearchFilters,
  AuditLogStats,
} from '../../../core/api/settings.api';
import type { TeamUser } from '../../../core/api/users.api';
import { formatRelative7Days } from '../../../core/utils/format';
import {
  Badge,
  Button,
  DateRangePicker,
  PageModule,
  Pagination,
  SearchField,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  type DateRangePreset,
  type DateRangeValue,
} from '../../../ui';
import {
  AUDIT_ACTION_OPTIONS,
  AUDIT_MODULES,
  AUDIT_MODULE_LABELS,
  getAuditActionMeta,
} from '../settings.constants';

export interface AuditLogTabProps {
  logs: AuditLogItem[];
  meta: AuditLogPaginationMeta;
  stats: AuditLogStats | null;
  loading: boolean;
  exporting: boolean;
  users: TeamUser[];
  filters: AuditLogSearchFilters;
  onFiltersChange: (patch: Partial<AuditLogSearchFilters>) => void;
  onResetFilters: () => void;
  onExportCsv: () => void;
  onSelectLog: (log: AuditLogItem) => void;
}

const LTR_TOKEN_REGEX =
  /(#[A-Za-z0-9-]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\$\d+(?:\.\d+)?|\bORD-\d{8}-\d+\b)/g;

function renderRichAuditDescription(log: AuditLogItem): ReactNode {
  const rawDesc = (log.description || log.entity_name || log.entity_type || '—').trim();
  const entityLower = (log.entity_type || '').toLowerCase();
  const isOrder = entityLower === 'order';
  const isLead = entityLower === 'lead';
  const targetUrl =
    isOrder && log.entity_id
      ? `/orders/${log.entity_id}`
      : isLead
        ? '/leads'
        : null;

  const parts = rawDesc.split(LTR_TOKEN_REGEX);
  let linkedLead = false;

  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^#?ORD-\d{8}-\d+$/i.test(part)) {
      const cleanOrderNum = part.replace(/^#/, '');
      return isOrder && log.entity_id ? (
        <Link
          key={idx}
          to={`/orders/${log.entity_id}`}
          className="settings-inline-link ltr"
          dir="ltr"
          onClick={(e) => e.stopPropagation()}
        >
          {cleanOrderNum}
        </Link>
      ) : (
        <bdi key={idx} dir="ltr">
          {part}
        </bdi>
      );
    }

    if (
      /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(part) ||
      /^\$\d+(?:\.\d+)?$/.test(part)
    ) {
      return (
        <bdi key={idx} dir="ltr" className="tabular-nums">
          {part}
        </bdi>
      );
    }

    if (
      targetUrl &&
      isLead &&
      !linkedLead &&
      log.entity_name &&
      part.includes(log.entity_name)
    ) {
      linkedLead = true;
      const splitIdx = part.indexOf(log.entity_name);
      const before = part.slice(0, splitIdx);
      const after = part.slice(splitIdx + log.entity_name.length);
      return (
        <Fragment key={idx}>
          {before}
          <Link
            to={targetUrl}
            className="settings-inline-link"
            onClick={(e) => e.stopPropagation()}
          >
            {log.entity_name}
          </Link>
          {after}
        </Fragment>
      );
    }

    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function AuditLogTab({
  logs,
  meta,
  stats,
  loading,
  exporting,
  users,
  filters,
  onFiltersChange,
  onResetFilters,
  onExportCsv,
  onSelectLog,
}: AuditLogTabProps) {
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');

  const userFilterOptions = useMemo(
    () => [
      { value: '', label: 'كل المستخدمين' },
      ...users.map((u) => ({ value: u.id, label: u.name })),
    ],
    [users],
  );

  const activeModule = filters.module || 'all';
  const activeAction = filters.action || 'all';
  const sensitiveCount = stats?.critical_actions_count ?? 0;

  const hasActiveFilter = Boolean(
    filters.search?.trim() ||
      filters.user_id ||
      (filters.module && filters.module !== 'all') ||
      (filters.action && filters.action !== 'all') ||
      filters.from_date ||
      filters.to_date ||
      filters.sensitive_only,
  );

  const dateRangeValue: DateRangeValue = {
    preset:
      !filters.from_date && !filters.to_date ? 'all' : datePreset,
    fromDate: filters.from_date || '',
    toDate: filters.to_date || '',
  };

  const handleDateRangeChange = (next: DateRangeValue) => {
    setDatePreset(next.preset);
    onFiltersChange({
      from_date: next.fromDate || undefined,
      to_date: next.toDate || undefined,
      page: 1,
    });
  };

  const handleResetAll = () => {
    setDatePreset('all');
    onResetFilters();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Single Compact Summary Line */}
      <div className="settings-summary-strip">
        <div className="settings-summary-line tabular-nums">
          <span>اليوم: <strong>{stats?.today_count ?? 0}</strong></span>
          <span className="settings-summary-sep" aria-hidden="true">·</span>
          <span>خلال 7 أيام: <strong>{stats?.week_count ?? 0}</strong></span>
          <span className="settings-summary-sep" aria-hidden="true">·</span>
          <span>الإجمالي: <strong>{stats?.total_count ?? meta.total ?? 0}</strong></span>
          {sensitiveCount > 0 && (
            <>
              <span className="settings-summary-sep" aria-hidden="true">·</span>
              <button
                type="button"
                className={`settings-sensitive-filter-btn ${filters.sensitive_only ? 'active' : ''}`}
                onClick={() =>
                  onFiltersChange({
                    sensitive_only: !filters.sensitive_only,
                    page: 1,
                  })
                }
                title="تصفية العمليات الحساسة والحذف ومحاولات الدخول الفاشلة"
              >
                <ShieldAlert size={13} />
                <span>عمليات حساسة: {sensitiveCount}</span>
              </button>
            </>
          )}
        </div>
      </div>

      <PageModule
        title="سجل الأنشطة والأمان"
        subtitle="مراقبة العمليات التشغيلية والتغييرات الحساسة مع حفظ القيم قبل وبعد التعديل"
        headerAction={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {hasActiveFilter && (
              <Button
                variant="ghost"
                size="sm"
                icon={<RotateCcw size={14} />}
                onClick={handleResetAll}
              >
                إعادة تعيين
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon={<Download size={14} />}
              loading={exporting}
              onClick={onExportCsv}
            >
              تصدير CSV
            </Button>
          </div>
        }
        noPadding
        footer={
          <Pagination
            page={meta.page}
            totalPages={meta.totalPages}
            totalItems={meta.total}
            pageSize={meta.pageSize}
            onPageChange={(nextPage) => onFiltersChange({ page: nextPage })}
            onPageSizeChange={(nextSize) => onFiltersChange({ pageSize: nextSize, page: 1 })}
            loading={loading}
          />
        }
      >
        {/* Filters Bar */}
        <div className="settings-audit-filters">
          <div className="settings-audit-filter-row">
            <div style={{ flex: '1 1 220px', minWidth: 190 }}>
              <SearchField
                value={filters.search || ''}
                onChange={(val) => onFiltersChange({ search: val, page: 1 })}
                placeholder="بحث في الوصف أو IP..."
              />
            </div>
            <div style={{ width: 175 }}>
              <Select
                ariaLabel="تصفية حسب الموظف"
                value={filters.user_id || ''}
                onChange={(val) => onFiltersChange({ user_id: val || undefined, page: 1 })}
                options={userFilterOptions}
                searchable
                searchPlaceholder="بحث عن موظف..."
              />
            </div>
            <div style={{ width: 185 }}>
              <Select
                ariaLabel="تصفية حسب نوع العملية"
                value={activeAction}
                onChange={(val) =>
                  onFiltersChange({ action: val === 'all' ? undefined : val, page: 1 })
                }
                options={AUDIT_ACTION_OPTIONS}
              />
            </div>
            <div style={{ width: 215 }}>
              <DateRangePicker
                value={dateRangeValue}
                onChange={handleDateRangeChange}
                ariaLabel="نطاق تاريخ السجلات"
              />
            </div>
          </div>

          <div className="settings-module-pills" role="tablist" aria-label="تصفية حسب الوحدة">
            {AUDIT_MODULES.map((m) => (
              <button
                key={m.key}
                type="button"
                role="tab"
                aria-selected={activeModule === m.key}
                className={`settings-module-pill ${activeModule === m.key ? 'active' : ''}`}
                onClick={() =>
                  onFiltersChange({
                    module: m.key === 'all' ? undefined : m.key,
                    include_logins: m.key === 'auth' ? true : undefined,
                    page: 1,
                  })
                }
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {loading && logs.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--stripe-ink-muted)' }}>
            جاري تحميل سجلات الأمان...
          </div>
        ) : logs.length === 0 ? (
          <div className="stripe-empty-state">
            <div className="stripe-empty-title">لا توجد سجلات مطابقة</div>
            <div className="stripe-empty-desc">
              لم يتم العثور على أحداث مطابقة لمعايير البحث أو النطاق الزمني المحدد.
            </div>
          </div>
        ) : (
          <Table className="settings-audit-table-wrap">
            <TableHead>
              <TableRow>
                <TableHeaderCell className="settings-col-date">التوقيت</TableHeaderCell>
                <TableHeaderCell className="settings-col-actor">المنفذ</TableHeaderCell>
                <TableHeaderCell className="settings-col-action">العملية</TableHeaderCell>
                <TableHeaderCell className="settings-col-module">الوحدة</TableHeaderCell>
                <TableHeaderCell className="settings-col-details">التفاصيل</TableHeaderCell>
                <TableHeaderCell className="settings-col-ip">عنوان IP</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {logs.map((log) => {
                const actionMeta = getAuditActionMeta(log.action);
                const moduleLabel = AUDIT_MODULE_LABELS[log.module] || log.module;
                const relTime = formatRelative7Days(log.created_at);

                return (
                  <TableRow
                    key={log.id}
                    clickable
                    onClick={() => onSelectLog(log)}
                  >
                    <TableCell className="settings-col-date tabular-nums">
                      <span title={relTime.tooltip}>{relTime.label}</span>
                    </TableCell>
                    <TableCell className="settings-col-actor">
                      <span
                        className="settings-audit-actor-name"
                        title={log.user?.email || undefined}
                      >
                        {log.user?.name || 'النظام'}
                      </span>
                    </TableCell>
                    <TableCell className="settings-col-action">
                      <Badge tone={actionMeta.tone} dot={false}>
                        {actionMeta.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="settings-col-module">
                      <span className="settings-audit-module-text">{moduleLabel}</span>
                    </TableCell>
                    <TableCell className="settings-col-details">
                      <div
                        className="settings-audit-desc-line"
                        title={log.description || log.entity_name || undefined}
                      >
                        {renderRichAuditDescription(log)}
                      </div>
                    </TableCell>
                    <TableCell className="settings-col-ip">
                      <span className="ltr tabular-nums settings-audit-ip" dir="ltr">
                        {log.ip_address || '—'}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </PageModule>
    </div>
  );
}
