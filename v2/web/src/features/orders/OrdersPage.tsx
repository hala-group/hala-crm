import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  MessageCircle,
  MoreHorizontal,
  Plus,
  ReceiptText,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { getOrders, type OrderItem, type OrderStatus } from '../../core/api/orders.api';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { formatArabicDate, formatDateShort, formatMoney, formatPhoneNumber, matchesPhone, normalizeSearchText } from '../../core/utils/format';
import {
  buildOrderWhatsAppUrl,
  getOrderStatusBadge,
  getRenewalBadge,
  needsRenewal,
} from '../../core/utils/orders-display';
import { openWhatsAppReminder } from '../../core/utils/renewal-reminder';
import {
  ActionMenu,
  Alert,
  Avatar,
  Badge,
  Button,
  Checkbox,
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
} from '../../ui';
import { DomainChip } from '../domains/DomainChip';
import { HistoricalOrderModal } from './components/HistoricalOrderModal';
import { BulkImportOrdersModal } from './components/BulkImportOrdersModal';
import { SalesReportModal } from './components/SalesReportModal';

type OrderTab = 'all' | 'renewal' | OrderStatus;
type OrderTypeFilter = 'all' | 'current' | 'historical';
const inTab = (order: OrderItem, tab: OrderTab): boolean =>
  tab === 'all' || (tab === 'renewal' ? needsRenewal(order) : order.status === tab);

const STATUS_ICONS = { check: CheckCircle2, clock: Clock, x: XCircle };

type SortKey = 'default' | 'customer' | 'amount' | 'expiry';
type SortDir = 'asc' | 'desc';

function OrdersTableSkeleton() {
  return (
    <div className="orders-skeleton-wrap" aria-busy="true" aria-label="جاري تحميل الطلبات">
      {Array.from({ length: 6 }).map((_, idx) => (
        <div key={idx} className="orders-skeleton-row">
          <span className="orders-skel-box is-check" />
          <div className="orders-skel-cust">
            <span className="orders-skel-circle" />
            <div className="orders-skel-lines">
              <span className="orders-skel-line is-w60" />
              <span className="orders-skel-line is-w85" />
            </div>
          </div>
          <div className="orders-skel-lines">
            <span className="orders-skel-line is-w70" />
            <span className="orders-skel-line is-w40" />
          </div>
          <span className="orders-skel-line is-w50" />
          <div className="orders-skel-lines">
            <span className="orders-skel-line is-w65" />
            <span className="orders-skel-line is-w45" />
          </div>
          <span className="orders-skel-box is-actions" />
        </div>
      ))}
    </div>
  );
}

export function OrdersPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { version: domainVersion } = useDomains();
  const role = (user?.role || '').toLowerCase();
  const canCreateOrder = role !== 'tech_support';
  const canManageHistorical = role === 'admin' || role === 'sales_supervisor';

  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<OrderTab>('all');
  const [typeFilter, setTypeFilter] = useState<OrderTypeFilter>('all');
  const [agentFilter, setAgentFilter] = useState('');
  const [search, setSearch] = useState('');

  const [sortKey, setSortKey] = useState<SortKey>('default');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [historicalOpen, setHistoricalOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 2800);
  };

  const loadOrders = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await getOrders();
      setOrders(data);
    } catch {
      setError('تعذّر تحميل قائمة الطلبات.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    setSelectedIds([]);
    void loadOrders();
  }, [loadOrders, domainVersion]);

  // Role-based isolation: sales_rep sees own assigned or fetched orders
  const scopedOrders = useMemo(() => {
    if (role !== 'sales_rep') return orders;
    const uid = user?.id;
    const uname = user?.name || '';
    return orders.filter(
      (o) =>
        (uid && (o.assignedToId === uid || o.fetchedByUserId === uid)) ||
        (uname && o.agentName.includes(uname)),
    );
  }, [orders, role, user?.id, user?.name]);

  const countOf = (tab: OrderTab) => scopedOrders.filter((order) => inTab(order, tab)).length;

  const agentOptions = useMemo(() => {
    const names = Array.from(
      new Set(scopedOrders.map((o) => o.agentName).filter((n) => n && n !== 'غير محدد')),
    );
    return [
      { value: '', label: 'كل المسؤولين' },
      ...names.map((n) => ({ value: n, label: n })),
    ];
  }, [scopedOrders]);

  const filteredAndSorted = useMemo(() => {
    const q = normalizeSearchText(search);

    const filtered = scopedOrders.filter((order) => {
      if (!inTab(order, activeTab)) return false;

      if (typeFilter === 'current' && order.isHistorical) return false;
      if (typeFilter === 'historical' && !order.isHistorical) return false;

      if (agentFilter && order.agentName !== agentFilter) return false;

      if (!q) return true;
      return (
        normalizeSearchText(order.customerName).includes(q) ||
        normalizeSearchText(order.orderNumber).includes(q) ||
        normalizeSearchText(order.servicesLabel).includes(q) ||
        normalizeSearchText(order.location).includes(q) ||
        matchesPhone(order.phone, search)
      );
    });

    if (sortKey === 'default') return filtered;

    const copy = [...filtered];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'customer') {
        cmp = a.customerName.localeCompare(b.customerName, 'ar');
      } else if (sortKey === 'amount') {
        cmp = (a.totalAmount || 0) - (b.totalAmount || 0);
      } else if (sortKey === 'expiry') {
        // Orders without an end come last.
        const end = (order: OrderItem) => Date.parse(order.expiresAt) || Number.MAX_SAFE_INTEGER;
        cmp = end(a) - end(b);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [scopedOrders, activeTab, typeFilter, agentFilter, search, sortKey, sortDir]);

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [activeTab, typeFilter, agentFilter, search, pageSize]);

  const totalItems = filteredAndSorted.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  const handleSelectTab = (tab: OrderTab) => {
    setActiveTab(tab);
    if (tab === 'renewal') {
      setSortKey('expiry');
      setSortDir('asc');
    } else if (sortKey === 'expiry' && activeTab === 'renewal') {
      setSortKey('default');
      setSortDir('asc');
    }
  };

  const handleToggleSort = (key: Exclude<SortKey, 'default'>) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'amount' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: Exclude<SortKey, 'default'>) => {
    if (sortKey !== key) {
      return <ArrowUpDown size={13} className="orders-sort-icon is-idle" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp size={13} className="orders-sort-icon is-active" aria-hidden="true" />
    ) : (
      <ArrowDown size={13} className="orders-sort-icon is-active" aria-hidden="true" />
    );
  };

  // Selection helpers
  const pageIds = useMemo(() => pageRows.map((r) => r.id), [pageRows]);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
  const somePageSelected =
    pageIds.some((id) => selectedIds.includes(id)) && !allPageSelected;

  const toggleSelectAllPage = (checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    } else {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    }
  };

  const toggleSelectRow = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    } else {
      setSelectedIds((prev) => prev.filter((x) => x !== id));
    }
  };

  const exportCsv = (sourceRows: OrderItem[] = filteredAndSorted) => {
    const headers = [
      'رقم الطلب',
      'اسم العميل',
      'الهاتف',
      'الخدمات',
      'الإجمالي',
      'المدفوع',
      'المتبقي',
      'العملة',
      'الحالة',
      'تاريخ الإنشاء',
      'تاريخ الانتهاء',
      'المسؤول',
    ];
    // A leading = + - @ would run as a formula in a spreadsheet; a phone number and an amount are safe.
    const escape = (val: string) =>
      `"${(/^[=+\-@\t]/.test(val) && !/^[+-]?[\d.]+$/.test(val) ? `'${val}` : val).replace(/"/g, '""')}"`;
    const rows = sourceRows.map((o) => [
      o.orderNumber,
      o.customerName,
      o.phone,
      o.servicesLabel,
      o.totalAmount.toFixed(2),
      o.paidAmount.toFixed(2),
      o.dueAmount.toFixed(2),
      o.currency,
      o.statusLabel,
      formatDateShort(o.createdAt),
      formatDateShort(o.expiresAt) || '—',
      o.agentName,
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(escape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hala-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toolItems = [
    {
      id: 'export',
      label: 'تصدير CSV',
      icon: <Download size={14} />,
      onSelect: () => exportCsv(filteredAndSorted),
    },
    ...(canManageHistorical
      ? [
          {
            id: 'import',
            label: 'استيراد إكسيل',
            icon: <FileSpreadsheet size={14} />,
            onSelect: () => setBulkImportOpen(true),
          },
          {
            id: 'historical',
            label: 'تسجيل طلب سابق',
            icon: <History size={14} />,
            onSelect: () => setHistoricalOpen(true),
          },
        ]
      : []),
    {
      id: 'report',
      label: 'تقرير المبيعات',
      icon: <BarChart3 size={14} />,
      onSelect: () => setReportOpen(true),
    },
  ];

  const hasActiveFilters =
    activeTab !== 'all' || typeFilter !== 'all' || Boolean(agentFilter) || Boolean(search.trim());

  const resetAllFilters = () => {
    setActiveTab('all');
    setTypeFilter('all');
    setAgentFilter('');
    setSearch('');
    setSortKey('default');
  };

  return (
    <div>
      <div className="dash-header">
        <div>
          <h2 className="dash-title">الطلبات</h2>
          <p className="dash-subtitle">الخدمات المباعة وحالتها ودفعاتها وتجديدها.</p>
        </div>

        <div className="page-actions-group">
          <ActionMenu
            label={canManageHistorical ? 'تصدير / استيراد' : 'تصدير'}
            icon={<Download size={14} />}
            items={toolItems}
          />
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="critical">{error}</Alert>
        </div>
      )}
      {notice && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="positive">{notice}</Alert>
        </div>
      )}

      {/* Bulk action bar (hidden unless items are selected) */}
      {selectedIds.length > 0 && (
        <div className="orders-bulk-bar">
          <span className="orders-bulk-count tabular-nums">
            تم تحديد {selectedIds.length} طلب
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                exportCsv(scopedOrders.filter((o) => selectedIds.includes(o.id)))
              }
            >
              <Download size={14} />
              <span>تصدير المحدد</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])}>
              إلغاء التحديد
            </Button>
          </div>
        </div>
      )}

      <PageModule
        noPadding
        headerAction={
          <div className="stripe-toolbar">
            <div className="segmented-tabs" role="tablist" aria-label="تصفية الطلبات">
              {(
                [
                  ['all', 'الكل'],
                  ['new', 'جديد'],
                  ['in_progress', 'قيد التنفيذ'],
                  ['completed', 'مكتمل'],
                  ['renewal', 'يحتاج تجديد'],
                  ['cancelled', 'ملغي'],
                ] as const
              ).map(([key, label]) => {
                const count = countOf(key);
                const isSelected = activeTab === key;
                const isDimmed = count === 0 && !isSelected;
                const isExpiringAlert = key === 'renewal' && count > 0;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`segmented-tab ${isSelected ? 'active' : ''} ${isDimmed ? 'is-dimmed' : ''} ${isExpiringAlert ? 'is-expiring-alert' : ''}`}
                    onClick={() => handleSelectTab(key)}
                  >
                    <span>{label}</span>
                    <span className="orders-tab-count tabular-nums">({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="filter-inline-bar">
              <div style={{ width: 132 }}>
                <Select
                  value={typeFilter}
                  onChange={(v) => setTypeFilter(v as OrderTypeFilter)}
                  options={[
                    { value: 'all', label: 'كل الأنواع' },
                    { value: 'current', label: 'طلبات حالية' },
                    { value: 'historical', label: 'طلبات سابقة' },
                  ]}
                />
              </div>

              {role !== 'sales_rep' && agentOptions.length > 1 && (
                <div style={{ width: 150 }}>
                  <Select
                    value={agentFilter}
                    onChange={setAgentFilter}
                    options={agentOptions}
                  />
                </div>
              )}

              <SearchField
                value={search}
                onChange={setSearch}
                placeholder="بحث برقم الطلب أو العميل..."
              />
            </div>
          </div>
        }
        footer={
          <Pagination
            page={safePage}
            totalPages={totalPages}
            totalItems={totalItems}
            pageSize={pageSize}
            pageSizeOptions={[10, 25, 50, 100]}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            loading={isLoading}
          />
        }
      >
        {isLoading && orders.length === 0 ? (
          <OrdersTableSkeleton />
        ) : pageRows.length === 0 ? (
          <div className="orders-empty-state">
            <ReceiptText size={28} className="orders-empty-icon" aria-hidden="true" />
            <div className="orders-empty-title">
              {hasActiveFilters ? 'لا توجد طلبات مطابقة للتصفية' : 'لا توجد طلبات مسجلة بعد'}
            </div>
            <p className="orders-empty-sub">
              {hasActiveFilters
                ? 'جرّب تغيير كلمات البحث أو إعادة تعيين التصفية لعرض جميع الطلبات.'
                : canManageHistorical ? 'ابدأ بإضافة أول طلب أو استيراد الطلبات السابقة.' : 'ابدأ بإضافة أول طلب.'}
            </p>
            {hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={resetAllFilters}>
                إعادة تعيين التصفية
              </Button>
            ) : (
              canCreateOrder && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus size={14} />}
                  onClick={() => navigate('/orders/new')}
                >
                  إنشاء طلب جديد
                </Button>
              )
            )}
          </div>
        ) : (
          <div className="orders-table-scroll">
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell style={{ width: 44 }}>
                    <Checkbox
                      checked={allPageSelected}
                      indeterminate={somePageSelected}
                      onChange={toggleSelectAllPage}
                      ariaLabel="تحديد جميع الطلبات في هذه الصفحة"
                    />
                  </TableHeaderCell>

                  <TableHeaderCell
                    aria-sort={
                      sortKey === 'customer'
                        ? sortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <button
                      type="button"
                      className="orders-sort-btn"
                      onClick={() => handleToggleSort('customer')}
                    >
                      <span>العميل</span>
                      {renderSortIcon('customer')}
                    </button>
                  </TableHeaderCell>

                  <TableHeaderCell>الخدمات</TableHeaderCell>
                  <TableHeaderCell>الحالة</TableHeaderCell>

                  <TableHeaderCell
                    align="end"
                    aria-sort={
                      sortKey === 'amount'
                        ? sortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <button
                      type="button"
                      className="orders-sort-btn is-end"
                      onClick={() => handleToggleSort('amount')}
                    >
                      <span>المبلغ</span>
                      {renderSortIcon('amount')}
                    </button>
                  </TableHeaderCell>

                  <TableHeaderCell
                    aria-sort={
                      sortKey === 'expiry'
                        ? sortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <button
                      type="button"
                      className="orders-sort-btn"
                      onClick={() => handleToggleSort('expiry')}
                    >
                      <span>التجديد</span>
                      {renderSortIcon('expiry')}
                    </button>
                  </TableHeaderCell>

                  <TableHeaderCell align="end" style={{ width: 120 }}>
                    إجراءات
                  </TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {pageRows.map((order) => {
                  const isChecked = selectedIds.includes(order.id);
                  const status = getOrderStatusBadge(order);
                  const StatusIcon = STATUS_ICONS[status.icon];
                  const renewal = getRenewalBadge(order);
                  const RenewalIcon = STATUS_ICONS[renewal?.icon ?? 'check'];
                  const waUrl = buildOrderWhatsAppUrl(order);

                  const rowMenuItems = [
                    {
                      id: 'open',
                      label: 'عرض تفاصيل الطلب',
                      icon: <ExternalLink size={14} />,
                      onSelect: () => navigate(`/orders/${order.id}`),
                    },
                    ...(waUrl && order.renewal
                      ? [
                          {
                            id: 'reminder',
                            label: 'إرسال تذكير تجديد',
                            icon: <MessageCircle size={14} />,
                            onSelect: () => openWhatsAppReminder(order),
                          },
                        ]
                      : []),
                    {
                      id: 'copy-num',
                      label: 'نسخ رقم الطلب',
                      icon: <Copy size={14} />,
                      onSelect: () => {
                        navigator.clipboard
                          ?.writeText(order.orderNumber)
                          .then(() => flashNotice('تم نسخ رقم الطلب.'))
                          .catch(() => {});
                      },
                    },
                  ];

                  return (
                    <TableRow
                      key={order.id}
                      clickable
                      tabIndex={0}
                      className={`orders-table-row ${isChecked ? 'is-selected' : ''}`}
                      onClick={() => navigate(`/orders/${order.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/orders/${order.id}`);
                        }
                      }}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={isChecked}
                          onChange={(checked) => toggleSelectRow(order.id, checked)}
                          ariaLabel={`تحديد طلب ${order.customerName}`}
                        />
                      </TableCell>

                      {/* Customer Cell */}
                      <TableCell>
                        <div className="orders-customer-cell">
                          <Avatar name={order.customerName} size="md" colorful />
                          <div className="orders-customer-meta">
                            <div className="orders-customer-name">
                              <span>{order.customerName}</span>
                              {order.isHistorical && <Badge tone="neutral">سابق</Badge>}
                              <DomainChip domainId={order.domainId} />
                            </div>
                            <div className="orders-customer-sub">
                              {order.phone && (
                                <span className="orders-ltr-isolate tabular-nums" dir="ltr">
                                  {formatPhoneNumber(order.phone)}
                                </span>
                              )}
                              {order.phone && (
                                <span className="orders-meta-sep" aria-hidden="true">
                                  ·
                                </span>
                              )}
                              <span
                                className="orders-order-num orders-ltr-isolate tabular-nums"
                                dir="ltr"
                              >
                                {order.orderNumber}
                              </span>
                            </div>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="orders-pkg-cell">
                          <div className="orders-pkg-name" dir="auto">
                            {order.servicesLabel}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <Badge tone={status.tone} icon={<StatusIcon size={12} strokeWidth={2.2} />}>
                          {status.label}
                        </Badge>
                      </TableCell>

                      {/* Amount Cell (right/end aligned directly under header) */}
                      <TableCell align="end">
                        <span
                          className="orders-amount-val orders-ltr-isolate tabular-nums"
                          dir="ltr"
                        >
                          {formatMoney(order.totalAmount, false, order.currency)}
                        </span>
                        {order.dueAmount > 0 && order.status !== 'cancelled' && (
                          <div className="orders-pkg-duration tabular-nums">
                            متبقي <span dir="ltr">{formatMoney(order.dueAmount, false, order.currency)}</span>
                          </div>
                        )}
                      </TableCell>

                      <TableCell>
                        {order.expiresAt ? (
                          <div className="orders-expiry-cell">
                            {renewal ? (
                              <div>
                                <Badge tone={renewal.tone} icon={<RenewalIcon size={12} strokeWidth={2.2} />}>
                                  {renewal.label}
                                </Badge>
                              </div>
                            ) : (
                              order.renewedById && <div>تم التجديد</div>
                            )}
                            <div className="orders-expiry-date tabular-nums">{formatArabicDate(order.expiresAt)}</div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </TableCell>

                      {/* Row Actions (hover/focus reveal, touch always visible) */}
                      <TableCell align="end" onClick={(e) => e.stopPropagation()}>
                        <div className="orders-row-actions">
                          {waUrl && (
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="orders-row-icon-btn is-wa"
                              aria-label={`تواصل واتساب مع ${order.customerName}`}
                              title="تواصل عبر واتساب"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <MessageCircle size={15} strokeWidth={1.85} />
                            </a>
                          )}
                          {canCreateOrder && order.renewal && (
                            <button
                              type="button"
                              className="orders-row-icon-btn"
                              aria-label={`تجديد خدمات ${order.customerName}`}
                              title="تجديد الخدمات"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/orders/new?renewFrom=${order.id}`);
                              }}
                            >
                              <RefreshCw size={14} strokeWidth={1.85} />
                            </button>
                          )}
                          <ActionMenu
                            iconOnly
                            icon={<MoreHorizontal size={15} />}
                            triggerClassName="stripe-row-action-btn"
                            ariaLabel="إجراءات"
                            title="إجراءات"
                            items={rowMenuItems}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </PageModule>

      <HistoricalOrderModal
        open={historicalOpen}
        onClose={() => setHistoricalOpen(false)}
        onSuccess={loadOrders}
      />

      <BulkImportOrdersModal
        open={bulkImportOpen}
        onClose={() => setBulkImportOpen(false)}
        onSuccess={loadOrders}
      />

      <SalesReportModal
        open={reportOpen}
        orders={filteredAndSorted}
        onClose={() => setReportOpen(false)}
        onExportCsv={() => exportCsv(filteredAndSorted)}
      />
    </div>
  );
}
