import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Edit3,
  MoreHorizontal,
  ShieldAlert,
  ShieldBan,
  Smartphone,
  XCircle,
} from 'lucide-react';
import type { UserDeviceItem } from '../../../core/api/settings.api';
import {
  formatArabicDateTime,
  formatRelative7Days,
  normalizeSearchText,
  parseUtcDate,
} from '../../../core/utils/format';
import {
  ActionMenu,
  Alert,
  Avatar,
  Badge,
  Button,
  Checkbox,
  Modal,
  PageModule,
  SearchField,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextField,
} from '../../../ui';
import { ROLE_LABELS } from '../settings.constants';

export interface DevicesTabProps {
  devices: UserDeviceItem[];
  loading: boolean;
  onApproveDevice: (device: UserDeviceItem, isCompanyDevice: boolean) => void;
  onRejectDevice: (device: UserDeviceItem) => void;
  onRevokeDevice: (device: UserDeviceItem) => void;
  onToggleCompanyDevice: (device: UserDeviceItem) => void;
  onRenameDevice: (device: UserDeviceItem, newName: string) => Promise<void>;
}

const DEVICE_STATUS_OPTIONS = [
  { value: 'all', label: 'كل الحالات' },
  { value: 'pending', label: 'بانتظار الموافقة' },
  { value: 'approved', label: 'المعتمدة' },
  { value: 'rejected', label: 'المرفوضة' },
  { value: 'revoked', label: 'المسحوبة' },
];

const OWNERSHIP_OPTIONS = [
  { value: 'all', label: 'الكل (شركة وشخصي)' },
  { value: 'company', label: 'أجهزة الشركة فقط' },
  { value: 'personal', label: 'الأجهزة الشخصية فقط' },
];

const arPluralRules = new Intl.PluralRules('ar');

function formatDeviceCountAr(n: number): string {
  const num = Math.max(0, Math.floor(n));
  if (num === 0) return '0 جهاز';
  if (num === 1) return 'جهاز واحد';
  if (num === 2) return 'جهازان';
  const rule = arPluralRules.select(num);
  if (rule === 'few') return `${num} أجهزة`;
  if (rule === 'many') return `${num} جهازاً`;
  return `${num} جهاز`;
}

function cleanBrowserShort(browser?: string | null): string {
  if (!browser) return '';
  return browser.replace(/^Google\s+/i, '').replace(/^Microsoft\s+/i, '').trim();
}

function cleanOsShort(os?: string | null): string {
  if (!os) return '';
  return os.replace(/\s*10\/11$/i, '').trim();
}

function getDeviceDisplayInfo(d: UserDeviceItem): {
  title: string;
  subtitle: string | null;
} {
  const shortBrowser = cleanBrowserShort(d.browser);
  const shortOs = cleanOsShort(d.os);
  const defaultTitle = [shortOs, shortBrowser].filter(Boolean).join(' · ') || 'جهاز غير معروف';

  const rawName = (d.device_name || '').trim();
  const autoPatterns = [
    `${d.browser || ''} على ${d.os || ''}`.trim(),
    `${d.os || ''} · ${d.browser || ''}`.trim(),
    `${shortOs} · ${shortBrowser}`.trim(),
    'جهاز غير معروف',
    '',
  ];
  const isCustomName = rawName.length > 0 && !autoPatterns.includes(rawName);

  if (isCustomName) {
    return {
      title: rawName,
      subtitle: [shortOs, shortBrowser].filter(Boolean).join(' · ') || null,
    };
  }
  return {
    title: defaultTitle,
    subtitle: null,
  };
}

export function DevicesTab({
  devices,
  loading,
  onApproveDevice,
  onRejectDevice,
  onRevokeDevice,
  onToggleCompanyDevice,
  onRenameDevice,
}: DevicesTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [ownershipFilter, setOwnershipFilter] = useState('all');
  const [pendingCompanyFlags, setPendingCompanyFlags] = useState<Record<string, boolean>>({});
  const [renameTarget, setRenameTarget] = useState<UserDeviceItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  const pendingSectionRef = useRef<HTMLDivElement>(null);

  const stats = useMemo(() => {
    const total = devices.length;
    const company = devices.filter((d) => d.is_company_device).length;
    const personal = total - company;
    const pending = devices.filter((d) => d.status === 'pending').length;
    return { total, company, personal, pending };
  }, [devices]);

  const pendingDevices = useMemo(
    () => devices.filter((d) => d.status === 'pending'),
    [devices],
  );

  const filteredDevices = useMemo(() => {
    const q = normalizeSearchText(search);
    const list = devices.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (ownershipFilter === 'company' && !d.is_company_device) return false;
      if (ownershipFilter === 'personal' && d.is_company_device) return false;
      if (!q) return true;
      const haystack = normalizeSearchText(
        `${d.device_name} ${d.user?.name || ''} ${d.user?.email || ''} ${d.ip_address || ''} ${d.os || ''} ${d.browser || ''}`,
      );
      return haystack.includes(q);
    });

    // Sort by last_used_at newest first (fallback created_at)
    return [...list].sort((a, b) => {
      const aDate = parseUtcDate(a.last_used_at || a.created_at)?.getTime() ?? 0;
      const bDate = parseUtcDate(b.last_used_at || b.created_at)?.getTime() ?? 0;
      return bDate - aDate;
    });
  }, [devices, search, statusFilter, ownershipFilter]);

  const getPendingCompanyFlag = (d: UserDeviceItem) =>
    pendingCompanyFlags[d.id] ?? Boolean(d.is_company_device);

  const setPendingCompanyFlag = (deviceId: string, val: boolean) => {
    setPendingCompanyFlags((prev) => ({ ...prev, [deviceId]: val }));
  };

  useEffect(() => {
    if (renameTarget) {
      setRenameValue(getDeviceDisplayInfo(renameTarget).title);
    }
  }, [renameTarget]);

  const handleRenameSubmit = async () => {
    if (!renameTarget || !renameValue.trim()) return;
    setRenaming(true);
    try {
      await onRenameDevice(renameTarget, renameValue.trim());
      setRenameTarget(null);
    } finally {
      setRenaming(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Compact Summary Line + Optional Pending Banner */}
      <div className="settings-summary-strip">
        <div className="settings-summary-line tabular-nums">
          <span>{formatDeviceCountAr(stats.total)}</span>
          <span className="settings-summary-sep" aria-hidden="true">·</span>
          <span>{stats.company} للشركة</span>
          <span className="settings-summary-sep" aria-hidden="true">·</span>
          <span>{stats.personal} شخصي</span>
        </div>
      </div>

      {stats.pending > 0 && (
        <Alert tone="warning" title="طلبات اعتماد أجهزة جديدة">
          <div className="settings-pending-banner-inner">
            <span>
              يوجد <strong className="tabular-nums">{stats.pending}</strong> طلب جهاز بانتظار المراجعة والاعتماد.
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                pendingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            >
              مراجعة
            </Button>
          </div>
        </Alert>
      )}

      {/* Pending Device Approval Cards (shown only when > 0) */}
      {pendingDevices.length > 0 && (
        <div ref={pendingSectionRef}>
          <PageModule
            title="طلبات الأجهزة المعلقة"
            subtitle="مراجعة واعتماد طلبات تسجيل الدخول الجديدة من أجهزة غير معروفة"
            headerAction={
              <Badge tone="warning" dot={false}>
                {pendingDevices.length} معلق
              </Badge>
            }
          >
            <div className="settings-pending-devices-list">
              {pendingDevices.map((d) => {
                const markAsCompany = getPendingCompanyFlag(d);
                const disp = getDeviceDisplayInfo(d);
                return (
                  <div key={d.id} className="settings-pending-device-card">
                    <div className="settings-pending-device-main">
                      <div className="settings-entity-icon warn">
                        <Smartphone size={18} />
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14 }}>{disp.title}</strong>
                          <Badge tone="warning" dot={false}>
                            بانتظار الموافقة
                          </Badge>
                        </div>
                        <div style={{ fontSize: 12.5, color: 'var(--stripe-ink-secondary)', marginTop: 3 }}>
                          الموظف: <strong>{d.user?.name || d.user_id}</strong>
                          {d.user?.email && (
                            <span className="ltr" dir="ltr" style={{ marginInlineStart: 6, color: 'var(--stripe-ink-muted)' }}>
                              ({d.user.email})
                            </span>
                          )}
                        </div>
                        <div className="settings-pending-meta">
                          {disp.subtitle && <span>{disp.subtitle}</span>}
                          {d.ip_address && (
                            <span className="ltr tabular-nums" dir="ltr">
                              IP: {d.ip_address}
                            </span>
                          )}
                          <span>تاريخ الطلب: {formatArabicDateTime(d.created_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="settings-pending-device-actions">
                      <label className="settings-inline-checkbox">
                        <Checkbox
                          checked={markAsCompany}
                          onChange={(checked) => setPendingCompanyFlag(d.id, checked)}
                          ariaLabel={`تعيين ${disp.title} كجهاز شركة`}
                        />
                        <span>تعيين كجهاز شركة</span>
                      </label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Button
                          variant="primary"
                          size="sm"
                          icon={<CheckCircle2 size={14} />}
                          onClick={() => onApproveDevice(d, markAsCompany)}
                        >
                          اعتماد الجهاز
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          icon={<XCircle size={14} />}
                          onClick={() => onRejectDevice(d)}
                        >
                          رفض
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </PageModule>
        </div>
      )}

      {/* Full Devices Directory Table */}
      <PageModule
        title="سجل الأجهزة المعتمدة والدخول"
        subtitle="الأجهزة المعتمدة يُسمح لها بتسجيل الدخول؛ وتُحتسب ساعات الحضور الرسمي عبر أجهزة الشركة فقط."
        noPadding={filteredDevices.length > 0}
        headerAction={
          <div className="settings-devices-toolbar">
            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="بحث بالجهاز أو الموظف أو IP"
              ariaLabel="بحث في الأجهزة"
              className="settings-devices-search"
            />
            <div style={{ width: 155 }}>
              <Select
                ariaLabel="تصفية حسب حالة الجهاز"
                value={statusFilter}
                onChange={setStatusFilter}
                options={DEVICE_STATUS_OPTIONS}
              />
            </div>
            <div style={{ width: 175 }}>
              <Select
                ariaLabel="تصفية حسب ملكية الجهاز"
                value={ownershipFilter}
                onChange={setOwnershipFilter}
                options={OWNERSHIP_OPTIONS}
              />
            </div>
          </div>
        }
      >
        {loading && devices.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--stripe-ink-muted)' }}>
            جاري تحميل الأجهزة...
          </div>
        ) : filteredDevices.length === 0 ? (
          <div className="stripe-empty-state">
            <div className="stripe-empty-title">لا توجد أجهزة مطابقة</div>
            <div className="stripe-empty-desc">جرّب تعديل خيارات البحث أو الفلترة لعرض باقي الأجهزة.</div>
          </div>
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>الجهاز</TableHeaderCell>
                <TableHeaderCell>الموظف</TableHeaderCell>
                <TableHeaderCell>الملكية</TableHeaderCell>
                <TableHeaderCell>آخر استخدام و IP</TableHeaderCell>
                <TableHeaderCell>الحالة</TableHeaderCell>
                <TableHeaderCell style={{ width: 52 }} aria-label="إجراءات" />
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredDevices.map((d) => {
                const disp = getDeviceDisplayInfo(d);
                const lastUseRef = d.last_used_at || d.created_at;
                const rel = formatRelative7Days(lastUseRef);
                const isUnused30Plus = rel.daysAgo !== null && rel.daysAgo >= 30;
                const showRoleCaption = Boolean(d.user?.role && d.user.role !== 'sales_rep');

                return (
                  <TableRow key={d.id}>
                    <TableCell>
                      <div style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                        {disp.title}
                      </div>
                      {disp.subtitle && (
                        <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }}>
                          {disp.subtitle}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                        <Avatar
                          name={d.user?.name || 'مستخدم'}
                          src={d.user?.avatar_url}
                          size="sm"
                          colorful
                        />
                        <div>
                          <div style={{ fontWeight: 500 }}>{d.user?.name || d.user_id}</div>
                          {showRoleCaption && d.user?.role && (
                            <div style={{ fontSize: 11.5, color: 'var(--stripe-ink-muted)' }}>
                              {ROLE_LABELS[d.user.role] || d.user.role}
                            </div>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {d.is_company_device ? (
                        <span
                          className="settings-device-owner-plain"
                          title="جهاز شركة: يُحتسب في الحضور الرسمي"
                        >
                          <Building2 size={13} style={{ color: 'var(--stripe-ink-muted)' }} />
                          <span>جهاز شركة</span>
                        </span>
                      ) : (
                        <Badge
                          tone="warning"
                          dot={false}
                          title="معتمد للدخول، ولا يُحتسب في الحضور"
                        >
                          جهاز شخصي
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="settings-device-usage-cell">
                        <span
                          className="settings-device-rel-time"
                          title={rel.tooltip}
                        >
                          {rel.label}
                        </span>
                        {d.ip_address && (
                          <span className="ltr tabular-nums settings-device-ip" dir="ltr">
                            {d.ip_address}
                          </span>
                        )}
                      </div>
                      {isUnused30Plus && rel.daysAgo !== null && (
                        <div className="settings-device-stale-note">
                          <ShieldAlert size={11} />
                          <span>غير مستخدم منذ {rel.daysAgo} يوماً</span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {d.status === 'approved' ? (
                        <span style={{ fontSize: 13, color: 'var(--stripe-ink-secondary)' }}>
                          معتمد
                        </span>
                      ) : d.status === 'pending' ? (
                        <Badge tone="warning" dot={false}>
                          بانتظار الموافقة
                        </Badge>
                      ) : d.status === 'revoked' ? (
                        <Badge tone="neutral" dot={false}>
                          مسحوب الصلاحية
                        </Badge>
                      ) : (
                        <Badge tone="critical" dot={false}>
                          مرفوض
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell align="end">
                      <ActionMenu
                        iconOnly
                        variant="ghost"
                        size="sm"
                        icon={<MoreHorizontal size={16} />}
                        triggerClassName="stripe-row-action-btn"
                        ariaLabel="إجراءات"
                        items={[
                          {
                            id: 'rename-dev',
                            label: 'تعديل الاسم',
                            icon: <Edit3 size={14} />,
                            onSelect: () => setRenameTarget(d),
                          },
                          {
                            id: 'toggle-company',
                            label: d.is_company_device
                              ? 'تحويل إلى جهاز شخصي'
                              : 'تعيين كجهاز شركة',
                            icon: <Building2 size={14} />,
                            onSelect: () => onToggleCompanyDevice(d),
                          },
                          ...(d.status !== 'approved'
                            ? [
                                {
                                  id: 'approve-dev',
                                  label: 'اعتماد الجهاز',
                                  icon: <CheckCircle2 size={14} />,
                                  onSelect: () => onApproveDevice(d, Boolean(d.is_company_device)),
                                },
                              ]
                            : []),
                          ...(d.status === 'pending'
                            ? [
                                {
                                  id: 'reject-dev',
                                  label: 'رفض الطلب',
                                  icon: <XCircle size={14} />,
                                  danger: true,
                                  onSelect: () => onRejectDevice(d),
                                },
                              ]
                            : []),
                          ...(d.status === 'approved'
                            ? [
                                {
                                  id: 'revoke-dev',
                                  label: isUnused30Plus ? 'إلغاء الاعتماد (مقترح)' : 'إلغاء الاعتماد',
                                  icon: <ShieldBan size={14} />,
                                  danger: true,
                                  onSelect: () => onRevokeDevice(d),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </PageModule>

      {/* Rename Device Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="تعديل اسم الجهاز"
        subtitle={renameTarget?.user?.name ? `للموظف: ${renameTarget.user.name}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenameTarget(null)}>
              إلغاء
            </Button>
            <Button variant="primary" loading={renaming} onClick={() => void handleRenameSubmit()}>
              حفظ الاسم
            </Button>
          </>
        }
      >
        <TextField
          label="الاسم المخصص للجهاز"
          placeholder="مثال: جهاز المبيعات الرئيسي"
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
        />
      </Modal>
    </div>
  );
}
