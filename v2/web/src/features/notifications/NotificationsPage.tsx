import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BellOff,
  CheckCheck,
  ChevronDown,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '../../core/context/AuthContext';
import { useNotifications } from '../../core/context/NotificationsContext';
import {
  CATEGORY_AR_LABELS,
  groupNotifications,
  type NotificationCategory,
  type NotificationItem,
} from '../../core/utils/notifications';
import { isAdminRole } from '../../core/utils/permissions';
import { Button } from '../../ui';
import {
  NotificationCategoryIcon,
  NotificationRow,
  NotificationSkeletonRows,
} from './NotificationRow';

type ReadFilter = 'all' | 'unread';
type CategoryFilter = 'all' | NotificationCategory;

const CATEGORY_CHIPS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'الكل' },
  { value: 'followup', label: CATEGORY_AR_LABELS.followup },
  { value: 'expiry', label: CATEGORY_AR_LABELS.expiry },
  { value: 'messages', label: CATEGORY_AR_LABELS.messages },
  { value: 'tasks', label: 'طلبات' },
];

export function NotificationsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { items, loading, error, unreadCount, refresh, markRead, markAllRead } =
    useNotifications();

  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [expandedClusters, setExpandedClusters] = useState<Record<string, boolean>>({});
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const touchStartY = useRef<number | null>(null);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (readFilter === 'unread' && item.status !== 'unread') return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      return true;
    });
  }, [items, readFilter, categoryFilter]);

  const sections = useMemo(() => groupNotifications(filteredItems), [filteredItems]);

  const handleOpenItem = (item: NotificationItem) => {
    if (item.status === 'unread') {
      markRead(item.id);
    }
    navigate(item.targetUrl);
  };

  const toggleCluster = (key: string) => {
    setExpandedClusters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (window.scrollY <= 4) {
      touchStartY.current = e.touches[0]?.clientY ?? null;
    } else {
      touchStartY.current = null;
    }
  };

  const handleTouchEnd = async (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartY.current === null) return;
    const endY = e.changedTouches[0]?.clientY ?? touchStartY.current;
    const delta = endY - touchStartY.current;
    touchStartY.current = null;
    if (delta > 70 && window.scrollY <= 4) {
      setPullRefreshing(true);
      await refresh(true);
      setPullRefreshing(false);
    }
  };

  return (
    <div
      className="notif-page-container"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Single Clean Header (no repeated titles) */}
      <header className="notif-page-header">
        <h1 className="page-title">الإشعارات</h1>

        <div className="notif-page-header-actions">
          {isAdminRole(user?.role) && (
            <Link to="/settings?tab=company" className="notif-prefs-link">
              <SlidersHorizontal size={14} strokeWidth={1.8} />
              <span>تفضيلات الإشعارات</span>
            </Link>
          )}

          <Button
            variant="secondary"
            size="sm"
            disabled={unreadCount === 0}
            onClick={() => markAllRead()}
          >
            <CheckCheck size={14} strokeWidth={1.85} />
            <span>تحديد الكل كمقروء</span>
          </Button>
        </div>
      </header>

      {/* Filter Bar: Read Tabs + Type Chips */}
      <div className="notif-filter-bar">
        <div className="segmented-tabs" role="tablist" aria-label="حالة القراءة">
          <button
            type="button"
            role="tab"
            aria-selected={readFilter === 'all'}
            className={`segmented-tab ${readFilter === 'all' ? 'active' : ''}`}
            onClick={() => setReadFilter('all')}
          >
            الكل
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={readFilter === 'unread'}
            className={`segmented-tab ${readFilter === 'unread' ? 'active' : ''}`}
            onClick={() => setReadFilter('unread')}
          >
            غير مقروء
            {unreadCount > 0 && (
              <span className="notif-tab-count tabular-nums">{unreadCount}</span>
            )}
          </button>
        </div>

        <div className="notif-chips-group" role="group" aria-label="تصفية حسب النوع">
          {CATEGORY_CHIPS.map((chip) => (
            <button
              key={chip.value}
              type="button"
              aria-pressed={categoryFilter === chip.value}
              className={`notif-chip ${categoryFilter === chip.value ? 'active' : ''}`}
              onClick={() => setCategoryFilter(chip.value)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {pullRefreshing && (
        <div className="notif-pull-hint">جاري التحديث...</div>
      )}

      {/* Centered Card Feed (~800px max width) */}
      <section className="stripe-module notif-feed-card" aria-label="قائمة الإشعارات">
        {loading && items.length === 0 ? (
          <NotificationSkeletonRows count={7} />
        ) : error && items.length === 0 ? (
          <div className="notif-state-box is-page">
            <p className="notif-state-text">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => refresh(false)}>
              <RefreshCw size={14} />
              <span>إعادة المحاولة</span>
            </Button>
          </div>
        ) : sections.length === 0 ? (
          <div className="notif-state-box is-page">
            <BellOff size={26} className="notif-state-icon" />
            <div className="notif-state-title">لا إشعارات جديدة</div>
            <p className="notif-state-sub">
              {readFilter === 'unread' || categoryFilter !== 'all'
                ? 'لا توجد إشعارات تطابق عوامل التصفية المحددة.'
                : 'ستظهر التنبيهات الجديدة للمتابعات والطلبات هنا تلقائياً.'}
            </p>
          </div>
        ) : (
          sections.map((section) => (
            <div key={section.label} className="notif-group-block">
              <div className="notif-group-header">{section.label}</div>

              <div className="notif-group-rows">
                {section.rows.map((row) => {
                  if (row.kind === 'single') {
                    return (
                      <NotificationRow
                        key={row.key}
                        item={row.item}
                        variant="full"
                        onOpen={handleOpenItem}
                        onMarkRead={markRead}
                      />
                    );
                  }

                  const isExpanded = Boolean(expandedClusters[row.key]);
                  return (
                    <div key={row.key} className="notif-cluster-wrap">
                      <button
                        type="button"
                        className={`notif-cluster-header ${row.unreadCount > 0 ? 'is-unread' : ''}`}
                        aria-expanded={isExpanded}
                        onClick={() => toggleCluster(row.key)}
                      >
                        <div className="notif-row-leading">
                          <span
                            className={`notif-unread-dot ${row.unreadCount > 0 ? 'visible' : ''}`}
                            aria-hidden="true"
                          />
                          <NotificationCategoryIcon category={row.category} />
                        </div>

                        <div className="notif-row-content">
                          <div className="notif-row-top">
                            <span className="notif-row-title">{row.summaryTitle}</span>
                            <span className="notif-cluster-count tabular-nums">
                              {isExpanded ? 'إخفاء' : 'عرض التفاصيل'}
                            </span>
                          </div>
                          <div className="notif-row-sub">
                            <span className="notif-sub-text">{row.summaryDetail}</span>
                          </div>
                        </div>

                        <ChevronDown
                          size={16}
                          className={`notif-cluster-chevron ${isExpanded ? 'is-open' : ''}`}
                        />
                      </button>

                      {isExpanded && (
                        <div className="notif-cluster-children">
                          {row.items.map((child) => (
                            <NotificationRow
                              key={child.id}
                              item={child}
                              variant="full"
                              onOpen={handleOpenItem}
                              onMarkRead={markRead}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
