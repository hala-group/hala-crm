import {
  ArrowUpLeft,
  Bell,
  CalendarClock,
  Check,
  Clock,
  MessageSquare,
  ReceiptText,
} from 'lucide-react';
import type {
  NotificationCategory,
  NotificationItem,
} from '../../core/utils/notifications';

export function NotificationCategoryIcon({
  category,
}: {
  category: NotificationCategory;
}) {
  const icon =
    category === 'followup' ? (
      <Clock size={15} strokeWidth={1.85} />
    ) : category === 'expiry' ? (
      <CalendarClock size={15} strokeWidth={1.85} />
    ) : category === 'messages' ? (
      <MessageSquare size={15} strokeWidth={1.85} />
    ) : category === 'tasks' ? (
      <ReceiptText size={15} strokeWidth={1.85} />
    ) : (
      <Bell size={15} strokeWidth={1.85} />
    );

  return (
    <span className={`notif-icon-circle is-${category}`} aria-hidden="true">
      {icon}
    </span>
  );
}

export interface NotificationRowProps {
  item: NotificationItem;
  variant: 'compact' | 'full';
  onOpen: (item: NotificationItem) => void;
  onMarkRead: (id: string) => void;
}

export function NotificationRow({
  item,
  variant,
  onOpen,
  onMarkRead,
}: NotificationRowProps) {
  const isUnread = item.status === 'unread';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(item);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      className={`notif-row notif-row-${variant} ${isUnread ? 'is-unread' : ''}`}
      onClick={() => onOpen(item)}
      onKeyDown={handleKeyDown}
    >
      {/* Unread dot + Linear Type Icon */}
      <div className="notif-row-leading">
        <span
          className={`notif-unread-dot ${isUnread ? 'visible' : ''}`}
          aria-hidden="true"
        />
        <NotificationCategoryIcon category={item.category} />
      </div>

      {/* Main Content: Short Title + Nearby Time, Single Secondary Line */}
      <div className="notif-row-content">
        <div className="notif-row-top">
          <span className="notif-row-title">{item.title}</span>
          <span className="notif-row-time tabular-nums">{item.timeLabel}</span>
        </div>

        {(item.phoneFormatted || item.secondaryText) && (
          <div className="notif-row-sub">
            {item.phoneFormatted && (
              <span className="notif-phone tabular-nums" dir="ltr">
                {item.phoneFormatted}
              </span>
            )}
            {item.phoneFormatted && item.secondaryText && (
              <span className="notif-sub-sep" aria-hidden="true">
                ·
              </span>
            )}
            {item.secondaryText && (
              <span className="notif-sub-text" dir="auto">
                {item.secondaryText}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Actions */}
      {variant === 'full' ? (
        <div className="notif-row-actions">
          {item.targetUrl !== '/notifications' && (
            <button
              type="button"
              className="notif-action-link"
              onClick={(e) => {
                e.stopPropagation();
                onOpen(item);
              }}
            >
              <ArrowUpLeft size={13} strokeWidth={1.8} />
              <span>{item.targetUrl.startsWith('/leads') ? 'فتح العميل' : 'فتح'}</span>
            </button>
          )}
          {isUnread && (
            <button
              type="button"
              className="notif-action-icon"
              title="تحديد كمقروء"
              aria-label="تحديد كمقروء"
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead(item.id);
              }}
            >
              <Check size={14} strokeWidth={2} />
            </button>
          )}
        </div>
      ) : (
        isUnread && (
          <div className="notif-row-compact-actions">
            <button
              type="button"
              className="notif-action-icon"
              title="تحديد كمقروء"
              aria-label="تحديد كمقروء"
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead(item.id);
              }}
            >
              <Check size={13} strokeWidth={2} />
            </button>
          </div>
        )
      )}
    </div>
  );
}

export function NotificationSkeletonRows({
  count = 6,
  compact = false,
}: {
  count?: number;
  compact?: boolean;
}) {
  return (
    <div className="notif-skeleton-list" aria-busy="true" aria-label="جاري التحميل">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className={`notif-skeleton-row ${compact ? 'is-compact' : ''}`}
        >
          <span className="notif-skeleton-circle" />
          <div className="notif-skeleton-lines">
            <span className="notif-skeleton-line is-title" />
            <span className="notif-skeleton-line is-sub" />
          </div>
        </div>
      ))}
    </div>
  );
}
