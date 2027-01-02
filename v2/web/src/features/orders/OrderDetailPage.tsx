import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Trash2,
  UserCog,
  UserRound,
  XCircle,
} from 'lucide-react';
import {
  getOrderById,
  removeOrderExtraItem,
  updateOrder,
  type OrderItem,
  type OrderStatus,
} from '../../core/api/orders.api';
import { apiErrorMessage } from '../../core/api/client';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { useGeoLookup } from '../../core/context/GeoLookupContext';
import {
  formatArabicDate,
  formatMoney,
  formatPhoneNumber,
} from '../../core/utils/format';
import {
  ORDER_STATUS_OPTIONS,
  buildOrderTimelineEntries,
  buildOrderWhatsAppUrl,
  elapsedPercent,
  formatMonths,
  getOrderStatusBadge,
  getPaymentBadge,
  getRenewalBadge,
} from '../../core/utils/orders-display';
import { ServiceInfoButton } from '../domains/ServiceInfo';
import { openWhatsAppReminder } from '../../core/utils/renewal-reminder';
import {
  ActionMenu,
  Alert,
  Badge,
  Button,
  Divider,
  PageModule,
  Select,
  TextArea,
} from '../../ui';
import {
  AddExtraItemModal,
  AddPaymentModal,
  AssignTeamModal,
  DeleteOrderModal,
  InvoicePreviewModal,
  SendInvoiceEmailModal,
} from './components/OrderDetailModals';

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = (user?.role || '').toLowerCase();
  const canSelectAgent = role === 'admin' || role === 'sales_supervisor';
  const canDeleteOrder = role === 'admin';
  const geoLookup = useGeoLookup();
  const { nameOf } = useDomains();

  const [order, setOrder] = useState<OrderItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Modals state
  const [addExtraOpen, setAddExtraOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Secondary card: Notes & Activity Tabs
  const [notesTab, setNotesTab] = useState<'notes' | 'activity'>('notes');
  const [showAllTimeline, setShowAllTimeline] = useState(false);

  // Inline note editing
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2500);
  };

  /** Reads the order again without hiding the page. */
  const refresh = async () => {
    if (!id) return;
    try {
      setOrder(await getOrderById(id));
    } catch {
      setError('تعذّر تحديث الطلب. أعد تحميل الصفحة.');
    }
  };

  const loadOrder = useCallback(async () => {
    if (!id) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await getOrderById(id);
      setOrder(data);
      setNoteDraft(data.notes || '');
    } catch {
      setError('تعذّر تحميل تفاصيل الطلب.');
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const handleStatus = async (status: OrderStatus) => {
    if (!order || status === order.status) return;
    setSavingStatus(true);
    setError(null);
    try {
      setOrder(await updateOrder(order.id, { status }));
      showToast('تم تغيير حالة الطلب');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر تغيير حالة الطلب.'));
    } finally {
      setSavingStatus(false);
    }
  };

  const handleRemoveExtra = async (itemId: string) => {
    if (!order) return;
    try {
      const updated = await removeOrderExtraItem(order.id, itemId);
      setOrder(updated);
      showToast('تم حذف البند الإضافي');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر حذف البند الإضافي.'));
    }
  };

  const handleSaveNote = async () => {
    if (!order) return;
    setSavingNote(true);
    setError(null);
    try {
      const updated = await updateOrder(order.id, { notes: noteDraft.trim() || null });
      setOrder(updated);
      setEditingNote(false);
      showToast('تم حفظ الملاحظة');
    } catch {
      setError('تعذّر حفظ الملاحظة.');
    } finally {
      setSavingNote(false);
    }
  };

  // Activity log: actual past lifecycle events only (newest first, max 5 before expand)
  const timelineEntries = useMemo(
    () => (order ? buildOrderTimelineEntries(order) : []),
    [order],
  );

  if (isLoading) {
    return (
      <div className="empty-box" style={{ paddingBlock: 72 }}>
        جاري تحميل تفاصيل الطلب...
      </div>
    );
  }

  if (error && !order) {
    return (
      <div style={{ maxWidth: 480, margin: '48px auto' }}>
        <Alert tone="critical" title="تعذّر العرض">
          <div>{error || 'الطلب غير موجود.'}</div>
          <div style={{ marginTop: 10 }}>
            <Link to="/orders">
              <Button variant="secondary" size="sm">
                العودة للطلبات
              </Button>
            </Link>
          </div>
        </Alert>
      </div>
    );
  }

  if (!order) return null;

  const headerBadge = getOrderStatusBadge(order);
  const renewalBadge = getRenewalBadge(order);
  const paymentBadge = getPaymentBadge(order);
  const money = (amount: number) => formatMoney(amount, false, order.currency);
  const waUrl = buildOrderWhatsAppUrl(order);
  const fetchedByName = order.fetchedBy?.name?.trim();
  const showDistinctSource = Boolean(fetchedByName && fetchedByName !== order.agentName);

  const statusIcon =
    headerBadge.icon === 'check' ? (
      <CheckCircle2 size={12} strokeWidth={2.2} />
    ) : headerBadge.icon === 'clock' ? (
      <Clock size={12} strokeWidth={2.2} />
    ) : (
      <XCircle size={12} strokeWidth={2.2} />
    );

  const actionItems = [
    {
      id: 'edit-order',
      label: 'تعديل تفاصيل الطلب',
      icon: <Edit3 size={14} />,
      onSelect: () => navigate(`/orders/new?editOrder=${order.id}`),
    },
    {
      id: 'invoice',
      label: 'معاينة وطباعة الفاتورة',
      icon: <FileText size={14} />,
      onSelect: () => setInvoiceOpen(true),
    },
    {
      id: 'email',
      label: 'إرسال الفاتورة بالبريد',
      icon: <Mail size={14} />,
      onSelect: () => setEmailOpen(true),
    },
    ...(waUrl && order.renewal
      ? [
          {
            id: 'whatsapp-reminder',
            label: 'إرسال تذكير تجديد (واتساب)',
            icon: <MessageCircle size={14} />,
            onSelect: () => openWhatsAppReminder(order),
          },
        ]
      : []),
    ...(order.leadId
      ? [
          {
            id: 'lead',
            label: 'فتح العميل المحتمل',
            icon: <UserRound size={14} />,
            onSelect: () => navigate(`/leads?leadId=${order.leadId}`),
          },
        ]
      : []),
    ...(canSelectAgent
      ? [
          {
            id: 'assign',
            label: 'تعديل المسؤولين',
            icon: <UserCog size={14} />,
            onSelect: () => setAssignOpen(true),
          },
        ]
      : []),
    ...(canDeleteOrder
      ? [
          {
            id: 'delete',
            label: 'حذف الطلب نهائياً',
            icon: <Trash2 size={14} />,
            onSelect: () => setDeleteOpen(true),
          },
        ]
      : []),
  ];

  return (
    <div className="order-detail-page">
      {/* Floating Copy / Action Toast */}
      {toastMsg && (
        <div className="order-floating-toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Back Link */}
      <div style={{ marginBottom: 14 }}>
        <Link to="/orders" className="order-back-link">
          <ArrowRight size={15} />
          <span>العودة إلى الطلبات</span>
        </Link>
      </div>

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="critical">{error}</Alert>
        </div>
      )}

      {/* 1. Header: Customer Name + ONE Combined Badge, Phone + Order#, ONE Primary + Identical Ghost Actions */}
      <header className="order-detail-header">
        <div className="order-detail-identity">
          <div className="order-detail-title-row">
            <h1 className="order-detail-title">{order.customerName}</h1>
            <Badge tone={headerBadge.tone} icon={statusIcon}>
              {headerBadge.label}
            </Badge>
          </div>

          <div className="order-detail-sub-row">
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
            <span className="orders-order-num orders-ltr-isolate tabular-nums" dir="ltr">
              {order.orderNumber}
            </span>
          </div>
        </div>

        <div className="order-detail-actions">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="stripe-btn stripe-btn-ghost order-ghost-btn"
            >
              <MessageCircle size={15} />
              <span>واتساب</span>
            </a>
          )}
          {order.phone && (
            <>
              <button
                type="button"
                onClick={() =>
                  geoLookup.open({
                    query: order.phone,
                    orderId: order.id,
                    customerName: order.customerName,
                  })
                }
                className="stripe-btn stripe-btn-ghost order-ghost-btn"
                title="معرفة الوقت الآن عند العميل"
              >
                <Clock size={15} />
                <span>التوقيت</span>
              </button>
            </>
          )}
          <ActionMenu
            label="إجراءات"
            variant="ghost"
            size="md"
            icon={<MoreHorizontal size={15} />}
            items={actionItems}
          />
          {order.renewal && (
            <Button
              variant="primary"
              size="md"
              icon={<RefreshCw size={15} />}
              onClick={() => navigate(`/orders/new?renewFrom=${order.id}`)}
            >
              تجديد الخدمات
            </Button>
          )}
        </div>
      </header>

      {/* Two-Column Desktop Layout -> Stacks to 1 Column on Mobile */}
      <div className="overview-grid order-detail-grid">
        {/* Primary Column: Services, Notes & Timeline */}
        <div className="overview-side order-detail-col">
          <PageModule title={`الخدمات (${order.items.length})`}>
            <ul className="order-services">
              {order.items.map((item) => (
                <li key={item.id}>
                  <div>
                    <div className="order-service-name" dir="auto">
                      {item.name} <ServiceInfoButton serviceId={item.serviceId} />
                    </div>
                    <div className="order-service-meta">
                      {item.recurring
                        ? `متجددة · ${formatMonths(item.durationMonths ?? 1)} · تنتهي ${formatArabicDate(item.expiresAt)}`
                        : 'مرة واحدة'}
                    </div>
                  </div>
                  <div className="order-service-price tabular-nums">
                    <span dir="ltr">{money(item.total)}</span>
                    {item.quantity > 1 && (
                      <span className="order-service-meta" dir="ltr">
                        {item.quantity} × {money(item.unitPrice)}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </PageModule>

          <PageModule
            title="الدفعات"
            headerAction={
              order.status !== 'cancelled' && order.dueAmount > 0 ? (
                <Button variant="ghost" size="sm" onClick={() => setPaymentOpen(true)}>
                  <Plus size={14} />
                  <span>تسجيل دفعة</span>
                </Button>
              ) : undefined
            }
          >
            {order.payments.length === 0 ? (
              <div className="order-note-empty">لم تُسجل أي دفعة بعد.</div>
            ) : (
              <ul className="order-services">
                {order.payments.map((payment) => (
                  <li key={payment.id}>
                    <div>
                      <div className="order-service-name">{payment.method || 'دفعة'}</div>
                      <div className="order-service-meta">
                        {formatArabicDate(payment.date)}
                        {payment.status !== 'paid' && ' · غير محصلة'}
                      </div>
                    </div>
                    <div className="order-service-price tabular-nums">
                      <span dir="ltr">{money(payment.amount)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </PageModule>

          {/* Tabbed Notes & Compact Activity Card (Secondary content) */}
          <PageModule noPadding>
            <div className="order-card-tabs-bar" role="tablist" aria-label="الملاحظات وسجل النشاط">
              <button
                type="button"
                role="tab"
                aria-selected={notesTab === 'notes'}
                className={`order-card-tab ${notesTab === 'notes' ? 'is-active' : ''}`}
                onClick={() => setNotesTab('notes')}
              >
                الملاحظات
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={notesTab === 'activity'}
                className={`order-card-tab ${notesTab === 'activity' ? 'is-active' : ''}`}
                onClick={() => setNotesTab('activity')}
              >
                سجل النشاط
              </button>
            </div>

            <div className="stripe-module-body order-notes-tab-body">
              {notesTab === 'notes' ? (
                <div className="order-note-section" role="tabpanel">
                  {editingNote ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <TextArea
                        rows={3}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="اكتب ملاحظة حول الطلب أو العميل..."
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingNote(false);
                            setNoteDraft(order.notes || '');
                          }}
                        >
                          إلغاء
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={savingNote}
                          onClick={handleSaveNote}
                        >
                          حفظ الملاحظة
                        </Button>
                      </div>
                    </div>
                  ) : order.notes ? (
                    <div className="order-note-display">
                      <div className="order-note-meta">
                        <div className="order-note-meta-info">
                          <span className="order-note-author orders-bidi-isolate" dir="auto">
                            {order.agentName}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="order-note-date orders-bidi-isolate tabular-nums" dir="rtl">
                            {formatArabicDate(order.createdAt)}
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setNoteDraft(order.notes || '');
                            setEditingNote(true);
                          }}
                        >
                          <Edit3 size={13} />
                          <span>تعديل</span>
                        </Button>
                      </div>
                      <p className="order-note-body" dir="auto">
                        {order.notes}
                      </p>
                    </div>
                  ) : (
                    <div className="order-note-empty-row">
                      <span className="order-note-empty">لا توجد ملاحظات</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setNoteDraft('');
                          setEditingNote(true);
                        }}
                      >
                        <Plus size={13} />
                        <span>إضافة ملاحظة</span>
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="order-timeline" role="tabpanel">
                  {timelineEntries.length === 0 ? (
                    <div className="order-note-empty">لا يوجد نشاط مسجل حتى الآن</div>
                  ) : (
                    <>
                      <ul className="order-timeline-list">
                        {(showAllTimeline ? timelineEntries : timelineEntries.slice(0, 5)).map(
                          (entry, index) => (
                            <li
                              key={entry.id}
                              className={`order-timeline-item ${index === 0 ? 'is-latest' : ''}`}
                            >
                              <span className="order-timeline-dot" aria-hidden="true" />
                              <div className="order-timeline-content">
                                <div className="order-timeline-title">{entry.title}</div>
                                {(entry.actor || entry.dateText) && (
                                  <div className="order-timeline-meta">
                                    {entry.actor && (
                                      <span className="orders-bidi-isolate" dir="auto">
                                        {entry.actor}
                                      </span>
                                    )}
                                    {entry.actor && entry.dateText && (
                                      <span aria-hidden="true"> · </span>
                                    )}
                                    {entry.dateText && (
                                      <span className="orders-bidi-isolate tabular-nums" dir="rtl">
                                        {entry.dateText}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </li>
                          ),
                        )}
                      </ul>
                      {timelineEntries.length > 5 && (
                        <button
                          type="button"
                          className="order-timeline-more-link"
                          onClick={() => setShowAllTimeline((prev) => !prev)}
                        >
                          {showAllTimeline ? 'عرض أقل' : 'عرض الكل'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </PageModule>
        </div>

        {/* 2. Secondary Column: Single-Column Sticky Summary Card */}
        <div className="overview-side order-detail-col order-summary-sticky">
          <PageModule title="ملخص الطلب">
            <Select
              label="حالة الطلب"
              value={order.status}
              onChange={(status) => void handleStatus(status as OrderStatus)}
              disabled={savingStatus}
              options={ORDER_STATUS_OPTIONS}
            />
            <Divider />
            {(order.renewal === 'expiring' || order.renewal === 'expired') && renewalBadge && (
              <>
                <div className="order-expiry-block">
                  <div className="order-expiry-block-head">
                    <span className="order-kv-label">الخدمات المتجددة</span>
                    <span className={`order-remaining-text is-${renewalBadge.tone} tabular-nums`}>
                      {renewalBadge.label}
                    </span>
                  </div>
                  <div
                    className="order-progress-track"
                    role="progressbar"
                    aria-label="ما مضى من مدة الخدمة"
                    aria-valuenow={elapsedPercent(order.startsAt, order.expiresAt)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`order-progress-fill is-${renewalBadge.tone}`}
                      style={{ width: `${elapsedPercent(order.startsAt, order.expiresAt)}%` }}
                    />
                  </div>
                </div>
                <Divider />
              </>
            )}

            {/* Group: السعر */}
            <div className="order-detail-group">
              <h3 className="order-group-title">السعر</h3>
              <div className="order-summary-list">
                <div className="order-summary-row">
                  <span className="order-summary-label">الخدمات</span>
                  <span className="order-summary-val order-amount-ltr tabular-nums" dir="ltr">
                    {money(order.price)}
                  </span>
                </div>

                <div className="order-summary-row">
                  <span className="order-summary-label">
                    <span>رسوم وخصومات</span>
                    <button
                      type="button"
                      className="order-extra-inline-link"
                      onClick={() => setAddExtraOpen(true)}
                    >
                      + إضافة بند
                    </button>
                  </span>
                  <span className="order-summary-val order-amount-ltr tabular-nums" dir="ltr">
                    {money(order.extraAmount)}
                  </span>
                </div>

                {order.extraItems.length > 0 && (
                  <div className="order-extra-sublist">
                    {order.extraItems.map((it) => (
                      <div key={it.id} className="order-extra-subrow">
                        <div className="order-extra-sub-title">
                          <span>{it.title}</span>
                          {it.notes && (
                            <span className="order-extra-sub-note">{it.notes}</span>
                          )}
                        </div>
                        <div className="order-extra-sub-end">
                          <span
                            className="order-summary-val order-amount-ltr tabular-nums"
                            dir="ltr"
                          >
                            {money(it.amount)}
                          </span>
                          <button
                            type="button"
                            className="notif-action-icon"
                            title="حذف البند"
                            aria-label={`حذف بند ${it.title}`}
                            onClick={() => handleRemoveExtra(it.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="order-summary-row order-total-row">
                  <span className="order-total-label">الإجمالي النهائي</span>
                  <span className="order-total-value order-amount-ltr tabular-nums" dir="ltr">
                    {money(order.totalAmount)}
                  </span>
                </div>

                <div className="order-summary-row">
                  <span className="order-summary-label">المدفوع</span>
                  <span className="order-summary-val order-amount-ltr tabular-nums" dir="ltr">
                    {money(order.paidAmount)}
                  </span>
                </div>
                <div className="order-summary-row">
                  <span className="order-summary-label">
                    <span>المتبقي</span>
                    {paymentBadge && <Badge tone={paymentBadge.tone}>{paymentBadge.label}</Badge>}
                  </span>
                  <span className="order-summary-val order-amount-ltr tabular-nums" dir="ltr">
                    {money(order.dueAmount)}
                  </span>
                </div>
              </div>
            </div>

            <Divider />

            {/* Group: التفاصيل */}
            <div className="order-detail-group">
              <h3 className="order-group-title">التفاصيل</h3>
              <div className="order-summary-list">
                <div className="order-summary-row">
                  <span className="order-summary-label">تاريخ البدء</span>
                  <span className="order-summary-val tabular-nums">
                    {formatArabicDate(order.startsAt)}
                  </span>
                </div>

                {order.expiresAt && (
                  <div className="order-summary-row">
                    <span className="order-summary-label">ينتهي في</span>
                    <span className="order-summary-val tabular-nums">{formatArabicDate(order.expiresAt)}</span>
                  </div>
                )}
                {order.renewedById && (
                  <div className="order-summary-row">
                    <span className="order-summary-label">التجديد</span>
                    <Link to={`/orders/${order.renewedById}`}>طلب التجديد</Link>
                  </div>
                )}

                <div className="order-summary-row">
                  <span className="order-summary-label">المجال</span>
                  <span className="order-summary-val">{nameOf(order.domainId)}</span>
                </div>

                <div className="order-summary-row">
                  <span className="order-summary-label">طريقة الدفع</span>
                  <span className="order-summary-val">{order.paymentMethod}</span>
                </div>

                <div className="order-summary-row">
                  <span className="order-summary-label">المكان</span>
                  <span className="order-summary-val" dir="auto">
                    {order.address ? `${order.address}، ${order.location}` : order.location}
                  </span>
                </div>

                <div className="order-summary-row">
                  <span className="order-summary-label">المسؤول</span>
                  <span className="order-summary-val">{order.agentName}</span>
                </div>

                {showDistinctSource && (
                  <div className="order-summary-row">
                    <span className="order-summary-label">مصدر الطلب</span>
                    <span className="order-summary-val">{fetchedByName}</span>
                  </div>
                )}

                {order.closedBy?.name && (
                  <div className="order-summary-row">
                    <span className="order-summary-label">أُغلق بواسطة</span>
                    <span className="order-summary-val">{order.closedBy.name}</span>
                  </div>
                )}
              </div>
            </div>
          </PageModule>
        </div>
      </div>

      {/* Modals */}
      <AddExtraItemModal
        open={addExtraOpen}
        orderId={order.id}
        currency={order.currency}
        onClose={() => setAddExtraOpen(false)}
        onUpdated={(updated) => {
          setOrder(updated);
          showToast('تمت إضافة البند الإضافي');
        }}
      />

      <AddPaymentModal
        open={paymentOpen}
        order={order}
        onClose={() => setPaymentOpen(false)}
        onAdded={() => {
          showToast('تم تسجيل الدفعة');
          void refresh();
        }}
      />

      <AssignTeamModal
        open={assignOpen}
        order={order}
        onClose={() => setAssignOpen(false)}
        onUpdated={(updated) => {
          setOrder(updated);
          showToast('تم تحديث مسؤولي الطلب');
        }}
      />

      <SendInvoiceEmailModal
        open={emailOpen}
        order={order}
        onClose={() => setEmailOpen(false)}
        onSent={() => showToast('تم إرسال الفاتورة بالبريد الإلكتروني')}
      />

      <InvoicePreviewModal
        open={invoiceOpen}
        order={order}
        onClose={() => setInvoiceOpen(false)}
      />

      <DeleteOrderModal
        open={deleteOpen}
        order={order}
        onClose={() => setDeleteOpen(false)}
        onDeleted={() => navigate('/orders')}
      />
    </div>
  );
}
