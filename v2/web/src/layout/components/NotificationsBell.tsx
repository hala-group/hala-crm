import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { useNotifications } from '../../core/context/NotificationsContext';
import type { NotificationItem } from '../../core/utils/notifications';
import { NotificationRow } from '../../features/notifications/NotificationRow';

export function NotificationsBell() {
  const navigate = useNavigate();
  const { items, loading, unreadCount, actionableUnreadCount, markRead, markAllRead } =
    useNotifications();

  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 68, left: 20 });

  const updateMenuPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = Math.min(390, window.innerWidth - 24);
    // Align popover with the inline-end edge of the trigger without clipping off viewport
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
    setMenuPos({
      top: rect.bottom + 8,
      left,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => updateMenuPosition();
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, updateMenuPosition]);

  const recent = useMemo(() => items.slice(0, 14), [items]);
  const todayItems = useMemo(
    () => recent.filter((item) => item.groupDate === 'اليوم'),
    [recent],
  );
  const olderItems = useMemo(
    () => recent.filter((item) => item.groupDate !== 'اليوم'),
    [recent],
  );

  const badgeText =
    actionableUnreadCount > 9 ? '9+' : String(actionableUnreadCount);

  const handleOpenItem = useCallback(
    (item: NotificationItem) => {
      if (item.status === 'unread') {
        void markRead(item.id);
      }
      setOpen(false);
      navigate(item.targetUrl || '/notifications');
    },
    [markRead, navigate],
  );

  const tooltipLabel =
    actionableUnreadCount > 0
      ? `الإشعارات · ${badgeText} غير مقروءة`
      : 'الإشعارات';

  return (
    <div style={{ position: 'relative' }}>
      <button
        ref={triggerRef}
        type="button"
        className={`header-ghost-icon-btn ${open ? 'is-open' : ''}`}
        aria-label={tooltipLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={tooltipLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <Bell size={19} strokeWidth={1.85} aria-hidden="true" />
        {actionableUnreadCount > 0 ? (
          <span className="header-bell-badge" dir="ltr">
            {badgeText}
          </span>
        ) : null}
      </button>

      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="header-notif-menu"
              role="dialog"
              aria-label="الإشعارات"
              style={{
                position: 'fixed',
                top: menuPos.top,
                left: menuPos.left,
                zIndex: 1300,
              }}
            >
              <div className="header-notif-header">
                <span className="header-notif-heading">الإشعارات</span>
                <button
                  type="button"
                  className="header-notif-markall"
                  disabled={unreadCount === 0}
                  onClick={() => void markAllRead()}
                >
                  <CheckCheck size={14} strokeWidth={2} aria-hidden="true" />
                  <span>تعليم الكل كمقروء</span>
                </button>
              </div>

              <div className="header-notif-list">
                {loading && recent.length === 0 ? (
                  <div className="header-notif-empty">جاري تحميل الإشعارات...</div>
                ) : recent.length === 0 ? (
                  <div className="header-notif-empty">لا توجد إشعارات حالياً</div>
                ) : (
                  <>
                    {todayItems.length > 0 ? (
                      <div className="header-notif-group">
                        <div className="header-notif-group-title">اليوم</div>
                        {todayItems.map((item) => (
                          <NotificationRow
                            key={item.id}
                            item={item}
                            variant="compact"
                            onOpen={handleOpenItem}
                            onMarkRead={(id) => void markRead(id)}
                          />
                        ))}
                      </div>
                    ) : null}

                    {olderItems.length > 0 ? (
                      <div className="header-notif-group">
                        <div className="header-notif-group-title">أقدم</div>
                        {olderItems.map((item) => (
                          <NotificationRow
                            key={item.id}
                            item={item}
                            variant="compact"
                            onOpen={handleOpenItem}
                            onMarkRead={(id) => void markRead(id)}
                          />
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </div>

              <div className="header-notif-footer">
                <button
                  type="button"
                  className="header-notif-viewall"
                  onClick={() => {
                    setOpen(false);
                    navigate('/notifications');
                  }}
                >
                  عرض الكل
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
