import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlarmClock,
  BarChart3,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronsUpDown,
  Clock,
  ContactRound,
  Mail,
  FolderKanban,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  MessagesSquare,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  ReceiptText,
  Settings,
  Tag,
  User as UserIcon,
  Users,
  X,
  KeyRound,
  Megaphone,
} from 'lucide-react';
import { useAuth } from '../core/context/AuthContext';
import { getConversations } from '../core/api/inbox.api';
import { countDueLeads } from '../core/api/leads.api';
import { getOrders } from '../core/api/orders.api';
import { getTasks } from '../core/api/tasks.api';
import { needsRenewal } from '../core/utils/orders-display';
import { getTeamConversations } from '../core/api/team-chat.api';
import { useDomains } from '../core/context/DomainContext';
import { useGeoLookup } from '../core/context/GeoLookupContext';
import { useRealtime } from '../core/context/RealtimeContext';
import { isAdminRole, isSupportRole, isSupervisorRole, normalizeUserRole } from '../core/utils/permissions';
import {
  computeTotalInboxUnread,
  INBOX_UNREAD_EVENT,
  readInboxReadMap,
} from '../core/utils/inbox';
import { countDueTasks, TASKS_CHANGED_EVENT } from '../core/utils/tasks';
import {
  computeTotalTeamUnread,
  TEAM_CHAT_UNREAD_EVENT,
} from '../core/utils/team-chat';
import { AnnouncementBanner } from '../features/announcements/AnnouncementBanner';
import { DomainSwitcher } from '../features/domains/DomainSwitcher';
import { Alert, Avatar, Button } from '../ui';
import { GlobalSearch } from './components/GlobalSearch';
import { GoogleCalendarCard } from './components/GoogleCalendarCard';
import { NotificationsBell } from './components/NotificationsBell';

export interface AppShellProps {
  title: string;
  children: ReactNode;
}

const COLLAPSED_STORAGE_KEY = 'hala_sidebar_collapsed';
const AUTO_COLLAPSE_BP = 1280;
const MOBILE_BP = 1024;

interface TooltipState {
  label: string;
  badgeText?: string;
  top: number;
  left: number;
}

function readStoredCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function computeInitialCollapsed(): boolean {
  if (typeof window !== 'undefined' && window.innerWidth < AUTO_COLLAPSE_BP) {
    return true;
  }
  return readStoredCollapsed();
}

function formatNavBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}

const ROLE_LABELS_AR: Record<string, string> = {
  admin: 'مدير النظام',
  sales_supervisor: 'مشرف مبيعات',
  sales_rep: 'موظف مبيعات',
  tech_support: 'دعم فني',
};

export function AppShell({ title: _title, children }: AppShellProps) {
  const { user, logout } = useAuth();
  const geoLookup = useGeoLookup();
  const realtime = useRealtime();
  const { status: domainStatus, version: domainVersion, isMissing: hasNoDomains } = useDomains();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState<boolean>(computeInitialCollapsed);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BP : false,
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);

  const [dueLeadsCount, setDueLeadsCount] = useState(0);
  const [expiringOrdersCount, setExpiringOrdersCount] = useState(0);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [unreadTeamChatCount, setUnreadTeamChatCount] = useState(0);
  const [dueTasksCount, setDueTasksCount] = useState(0);

  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const sidebarRef = useRef<HTMLElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);

  const userTriggerRef = useRef<HTMLButtonElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const [userMenuPos, setUserMenuPos] = useState<{ bottom: number; right: number }>({
    bottom: 72,
    right: 14,
  });

  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const [createMenuPos, setCreateMenuPos] = useState<{ top: number; left: number }>({
    top: 64,
    left: 20,
  });

  const showCollapsedVisuals = collapsed && !isMobileViewport;
  const isAdmin = isAdminRole(user?.role);
  const isSupport = isSupportRole(user?.role);
  const canViewPerformance = isAdmin || isSupervisorRole(user?.role);
  const canManageTeam = isAdmin || isSupervisorRole(user?.role);
  const canAccessLeads = !isSupport;

  // Responsive viewport listener: mobile drawer (<1024px) & auto-collapse (<1280px)
  useEffect(() => {
    const compactMedia = window.matchMedia(`(max-width: ${AUTO_COLLAPSE_BP - 1}px)`);
    const mobileMedia = window.matchMedia(`(max-width: ${MOBILE_BP - 1}px)`);

    const syncViewport = () => {
      setIsMobileViewport(mobileMedia.matches);
      if (!mobileMedia.matches) {
        setMobileOpen(false);
      }
    };

    const onCompactChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setCollapsed(true);
      } else {
        setCollapsed(readStoredCollapsed());
      }
    };

    syncViewport();
    compactMedia.addEventListener('change', onCompactChange);
    mobileMedia.addEventListener('change', syncViewport);

    return () => {
      compactMedia.removeEventListener('change', onCompactChange);
      mobileMedia.removeEventListener('change', syncViewport);
    };
  }, []);

  // Scroll shadow listener for sticky topbar
  useEffect(() => {
    const checkScroll = () => {
      const scrolled = window.scrollY > 4 || document.documentElement.scrollTop > 4;
      setIsScrolled(scrolled);
    };
    checkScroll();
    window.addEventListener('scroll', checkScroll, { passive: true });
    return () => window.removeEventListener('scroll', checkScroll);
  }, []);

  // Close mobile drawer on route navigation
  useEffect(() => {
    setMobileOpen(false);
    setTooltip(null);
  }, [location.pathname, location.search]);

  // Mobile drawer focus trap, Esc key, body scroll lock, focus restoration
  useEffect(() => {
    if (!mobileOpen || !isMobileViewport) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const getFocusable = () => {
      const root = sidebarRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
    };

    const raf = window.requestAnimationFrame(() => {
      const focusables = getFocusable();
      focusables[0]?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getFocusable();
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !sidebarRef.current?.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !sidebarRef.current?.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      } else {
        mobileMenuBtnRef.current?.focus();
      }
    };
  }, [isMobileViewport, mobileOpen]);

  // Load live sidebar badge counts (leads, orders, inbox, team chat)
  const loadBadges = useCallback(async () => {
    try {
      const [dueLeads, ordersRes, convsRes, teamRes, tasksRes] = await Promise.all([
        countDueLeads().catch(() => null),
        getOrders().catch(() => null),
        getConversations().catch(() => null),
        getTeamConversations().catch(() => null),
        getTasks('mine', 'open').catch(() => null),
      ]);

      if (dueLeads !== null) {
        setDueLeadsCount(dueLeads);
      }
      if (ordersRes) {
        setExpiringOrdersCount(
          ordersRes.filter(needsRenewal).length,
        );
      }
      if (convsRes) {
        setUnreadInboxCount(computeTotalInboxUnread(convsRes, readInboxReadMap()));
      }
      if (teamRes) {
        setUnreadTeamChatCount(computeTotalTeamUnread(teamRes));
      }
      if (tasksRes) setDueTasksCount(countDueTasks(tasksRes));
    } catch {
      // keep previous counts
    }
  }, []);

  useEffect(() => {
    if (domainStatus === 'idle') return;
    void loadBadges();
    const timer = window.setInterval(() => {
      void loadBadges();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadBadges, domainStatus, domainVersion]);

  useEffect(() => {
    const onTasksChanged = () =>
      void getTasks('mine', 'open').then((tasks) => setDueTasksCount(countDueTasks(tasks))).catch(() => undefined);
    window.addEventListener(TASKS_CHANGED_EVENT, onTasksChanged);
    return () => window.removeEventListener(TASKS_CHANGED_EVENT, onTasksChanged);
  }, []);

  // Listen to immediate unread badge events from InboxPage and TeamChatPage
  useEffect(() => {
    const onInboxUnread = (e: Event) => {
      setUnreadInboxCount((e as CustomEvent<{ totalUnread: number }>).detail.totalUnread);
    };
    const onTeamUnread = (e: Event) => {
      setUnreadTeamChatCount((e as CustomEvent<{ totalUnread: number }>).detail.totalUnread);
    };
    window.addEventListener(INBOX_UNREAD_EVENT, onInboxUnread);
    window.addEventListener(TEAM_CHAT_UNREAD_EVENT, onTeamUnread);
    return () => {
      window.removeEventListener(INBOX_UNREAD_EVENT, onInboxUnread);
      window.removeEventListener(TEAM_CHAT_UNREAD_EVENT, onTeamUnread);
    };
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      setTooltip(null);
      return next;
    });
  };

  // Upward User Menu placement
  const updateUserMenuPos = useCallback(() => {
    const el = userTriggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setUserMenuPos({
      bottom: window.innerHeight - rect.top + 8,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  }, []);

  useLayoutEffect(() => {
    if (!userMenuOpen) return;
    updateUserMenuPos();
  }, [userMenuOpen, updateUserMenuPos]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(t) &&
        userTriggerRef.current &&
        !userTriggerRef.current.contains(t)
      ) {
        setUserMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false);
        userTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updateUserMenuPos);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updateUserMenuPos);
    };
  }, [updateUserMenuPos, userMenuOpen]);

  // Create menu placement
  const updateCreateMenuPos = useCallback(() => {
    const el = createTriggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setCreateMenuPos({
      top: rect.bottom + 8,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - 280)),
    });
  }, []);

  useLayoutEffect(() => {
    if (!createMenuOpen) return;
    updateCreateMenuPos();
  }, [createMenuOpen, updateCreateMenuPos]);

  useEffect(() => {
    if (!createMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        createMenuRef.current &&
        !createMenuRef.current.contains(t) &&
        createTriggerRef.current &&
        !createTriggerRef.current.contains(t)
      ) {
        setCreateMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCreateMenuOpen(false);
        createTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updateCreateMenuPos);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updateCreateMenuPos);
    };
  }, [createMenuOpen, updateCreateMenuPos]);

  // Profile modal Esc close
  useEffect(() => {
    if (!profileModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [profileModalOpen]);

  const showNavTooltip = useCallback(
    (el: HTMLElement | null, label: string, badgeCount?: number) => {
      if (!showCollapsedVisuals || !el) return;
      const rect = el.getBoundingClientRect();
      setTooltip({
        label,
        badgeText: badgeCount && badgeCount > 0 ? formatNavBadge(badgeCount) : undefined,
        top: rect.top + rect.height / 2,
        left: rect.left - 10,
      });
    },
    [showCollapsedVisuals],
  );

  const hideNavTooltip = useCallback(() => {
    setTooltip(null);
  }, []);

  const navHoverProps = useCallback(
    (label: string, badgeCount?: number) => ({
      onMouseEnter: (e: React.MouseEvent<HTMLElement>) =>
        showNavTooltip(e.currentTarget, label, badgeCount),
      onMouseLeave: hideNavTooltip,
      onFocus: (e: React.FocusEvent<HTMLElement>) =>
        showNavTooltip(e.currentTarget, label, badgeCount),
      onBlur: hideNavTooltip,
    }),
    [hideNavTooltip, showNavTooltip],
  );

  const userRoleLabel =
    ROLE_LABELS_AR[normalizeUserRole(user?.role)] || 'موظف مبيعات';

  return (
    <div className="shell-root">
      {mobileOpen ? (
        <div
          className="shell-mobile-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <aside
        ref={sidebarRef}
        className={`shell-sidebar ${showCollapsedVisuals ? 'is-collapsed' : ''} ${mobileOpen ? 'open' : ''}`}
        aria-label="القائمة الرئيسية"
      >
        <div className="shell-brand">
          <div className="shell-brand-link" onClick={() => navigate('/')}>
            {showCollapsedVisuals ? (
              <img src="/logo.webp" alt="Hala CRM" className="shell-logo-mark" />
            ) : (
              <>
                <img src="/logo.webp" alt="" className="shell-logo-mark" />
                <span className="shell-logo-name">Hala CRM</span>
              </>
            )}
          </div>

          {!isMobileViewport ? (
            <button
              type="button"
              className="shell-collapse-btn"
              onClick={toggleCollapsed}
              title={showCollapsedVisuals ? 'توسيع القائمة' : 'طي القائمة'}
              aria-label={showCollapsedVisuals ? 'توسيع القائمة' : 'طي القائمة'}
              aria-expanded={!showCollapsedVisuals}
            >
              {showCollapsedVisuals ? (
                <PanelRightOpen size={17} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <PanelRightClose size={17} strokeWidth={1.8} aria-hidden="true" />
              )}
            </button>
          ) : (
            <button
              type="button"
              className="shell-mobile-close-btn"
              onClick={() => setMobileOpen(false)}
              aria-label="إغلاق القائمة"
              title="إغلاق القائمة"
            >
              <X size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </div>

        <nav className="shell-nav" aria-label="التنقل الرئيسي">
          <div className="shell-nav-section">العمل اليومي</div>

          <NavLink
            to="/"
            end
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('لوحة التحكم')}
          >
            <span className="shell-nav-icon-wrap">
              <LayoutDashboard size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">لوحة التحكم</span>
          </NavLink>

          <NavLink
            to="/tasks"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('المهام', dueTasksCount)}
          >
            <span className="shell-nav-icon-wrap">
              <ListChecks size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
              {showCollapsedVisuals && dueTasksCount > 0 ? (
                <span className="nav-badge-dot" aria-hidden="true" />
              ) : null}
            </span>
            <span className="shell-nav-label">المهام</span>
            {dueTasksCount > 0 ? (
              <span className="nav-badge nav-badge-action" dir="ltr">
                {formatNavBadge(dueTasksCount)}
              </span>
            ) : null}
          </NavLink>

          {canAccessLeads ? (
            <NavLink
              to="/leads"
              className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
              {...navHoverProps('العملاء المحتملون', dueLeadsCount)}
            >
              <span className="shell-nav-icon-wrap">
                <Users size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
                {showCollapsedVisuals && dueLeadsCount > 0 ? (
                  <span className="nav-badge-dot" aria-hidden="true" />
                ) : null}
              </span>
              <span className="shell-nav-label">العملاء المحتملون</span>
              {dueLeadsCount > 0 ? (
                <span className="nav-badge nav-badge-action" dir="ltr">
                  {formatNavBadge(dueLeadsCount)}
                </span>
              ) : null}
            </NavLink>
          ) : null}

          {canAccessLeads ? (
            <NavLink
              to="/directory"
              className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
              {...navHoverProps('الشركات والأفراد')}
            >
              <span className="shell-nav-icon-wrap">
                <ContactRound size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
              </span>
              <span className="shell-nav-label">الشركات والأفراد</span>
            </NavLink>
          ) : null}

          <NavLink
            to="/orders"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('الطلبات', expiringOrdersCount)}
          >
            <span className="shell-nav-icon-wrap">
              <ReceiptText size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">الطلبات</span>
            {expiringOrdersCount > 0 ? (
              <span className="nav-badge nav-badge-neutral" dir="ltr">
                {formatNavBadge(expiringOrdersCount)}
              </span>
            ) : null}
          </NavLink>

          <div className="shell-nav-section">التواصل</div>

          <NavLink
            to="/inbox"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('رسائل العملاء', unreadInboxCount)}
          >
            <span className="shell-nav-icon-wrap">
              <MessageSquare size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
              {showCollapsedVisuals && unreadInboxCount > 0 ? (
                <span className="nav-badge-dot" aria-hidden="true" />
              ) : null}
            </span>
            <span className="shell-nav-label">رسائل العملاء</span>
            {unreadInboxCount > 0 ? (
              <span className="nav-badge nav-badge-action" dir="ltr">
                {formatNavBadge(unreadInboxCount)}
              </span>
            ) : null}
          </NavLink>

          <NavLink
            to="/emails"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('البريد')}
          >
            <span className="shell-nav-icon-wrap">
              <Mail size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">البريد</span>
          </NavLink>

          <NavLink
            to="/team-chat"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('دردشة الفريق', unreadTeamChatCount)}
          >
            <span className="shell-nav-icon-wrap">
              <MessagesSquare size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">دردشة الفريق</span>
            {unreadTeamChatCount > 0 ? (
              <span className="nav-badge nav-badge-neutral" dir="ltr">
                {formatNavBadge(unreadTeamChatCount)}
              </span>
            ) : null}
          </NavLink>

          <NavLink
            to="/announcements"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('إعلانات الإدارة')}
          >
            <span className="shell-nav-icon-wrap">
              <Megaphone size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">إعلانات الإدارة</span>
          </NavLink>

          <div className="shell-nav-section">التحليلات</div>

          {canViewPerformance ? (
            <NavLink
              to="/performance"
              className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
              {...navHoverProps('أداء الفريق')}
            >
              <span className="shell-nav-icon-wrap">
                <BarChart3 size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
              </span>
              <span className="shell-nav-label">أداء الفريق</span>
            </NavLink>
          ) : null}

          {!isSupport ? (
            <NavLink
              to="/service-reports"
              className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
              {...navHoverProps('تقارير الخدمات')}
            >
              <span className="shell-nav-icon-wrap">
                <ChartNoAxesCombined size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
              </span>
              <span className="shell-nav-label">تقارير الخدمات</span>
            </NavLink>
          ) : null}

          <NavLink
            to="/subscribers-map"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('خريطة العملاء')}
          >
            <span className="shell-nav-icon-wrap">
              <MapPin size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">خريطة العملاء</span>
          </NavLink>

          <div className="shell-nav-section">النظام</div>

          <NavLink
            to="/files"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('مدير الملفات')}
          >
            <span className="shell-nav-icon-wrap">
              <FolderKanban size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">مدير الملفات</span>
          </NavLink>

          <NavLink
            to="/passwords"
            className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
            {...navHoverProps('كلمات المرور')}
          >
            <span className="shell-nav-icon-wrap">
              <KeyRound size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
            </span>
            <span className="shell-nav-label">كلمات المرور</span>
          </NavLink>

          {isAdmin ? (
            <NavLink
              to="/settings"
              className={({ isActive }) => `shell-nav-link ${isActive ? 'active' : ''}`}
              {...navHoverProps('الإعدادات')}
            >
              <span className="shell-nav-icon-wrap">
                <Settings size={20} strokeWidth={1.75} className="shell-nav-icon" aria-hidden="true" />
              </span>
              <span className="shell-nav-label">الإعدادات</span>
            </NavLink>
          ) : null}
        </nav>

        <div className="shell-sidebar-footer">
          <button
            ref={userTriggerRef}
            type="button"
            className={`shell-user-trigger ${userMenuOpen ? 'is-open' : ''}`}
            onClick={() => setUserMenuOpen((v) => !v)}
            aria-expanded={userMenuOpen}
            aria-haspopup="menu"
            aria-label={user?.name || 'حساب المستخدم'}
            {...navHoverProps(`${user?.name || 'مستخدم النظام'} · ${userRoleLabel}`)}
          >
            <span className="shell-user-avatar-wrap">
              <Avatar name={user?.name || 'مستخدم النظام'} size="sm" colorful />
              <span className="shell-user-presence" aria-hidden="true" />
            </span>
            <div className="shell-user-info shell-user-text">
              <div className="shell-user-name">{user?.name || 'مستخدم النظام'}</div>
              <div className="shell-user-role">{userRoleLabel}</div>
            </div>
            <ChevronsUpDown
              size={14}
              strokeWidth={1.85}
              className="shell-user-chevron"
              aria-hidden="true"
            />
          </button>

          {userMenuOpen
            ? createPortal(
                <div
                  ref={userMenuRef}
                  className="dropdown-menu shell-user-popover"
                  role="menu"
                  aria-label="قائمة المستخدم"
                  style={{
                    position: 'fixed',
                    bottom: userMenuPos.bottom,
                    right: userMenuPos.right,
                    zIndex: 1300,
                    minWidth: 210,
                  }}
                >
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setProfileModalOpen(true);
                    }}
                  >
                    <UserIcon size={15} strokeWidth={1.85} aria-hidden="true" />
                    <span>الملف الشخصي</span>
                  </button>

                  <div className="dropdown-divider" />

                  <button
                    type="button"
                    className="dropdown-item is-danger"
                    role="menuitem"
                    onClick={() => {
                      setUserMenuOpen(false);
                      logout();
                    }}
                  >
                    <LogOut size={15} strokeWidth={1.85} aria-hidden="true" />
                    <span>تسجيل الخروج</span>
                  </button>
                </div>,
                document.body,
              )
            : null}
        </div>
      </aside>

      {/* RTL collapsed sidebar tooltip (opens toward the left, immune to nav overflow clipping) */}
      {tooltip && showCollapsedVisuals
        ? createPortal(
            <div
              className="shell-collapsed-tooltip"
              role="tooltip"
              style={{
                position: 'fixed',
                top: tooltip.top,
                left: tooltip.left,
                zIndex: 1400,
              }}
            >
              <span>{tooltip.label}</span>
              {tooltip.badgeText ? (
                <span className="shell-collapsed-tooltip-badge" dir="ltr">
                  {tooltip.badgeText}
                </span>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      <div className="shell-main">
        <header className={`shell-topbar ${isScrolled ? 'is-scrolled' : ''}`}>
          <div className="shell-topbar-start">
            <button
              ref={mobileMenuBtnRef}
              type="button"
              className="header-ghost-icon-btn shell-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="فتح القائمة"
              aria-expanded={mobileOpen}
              title="فتح القائمة"
            >
              <Menu size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
            <GlobalSearch />
          </div>

          <div className="shell-topbar-actions">
            <DomainSwitcher />

            <button
              type="button"
              className="header-ghost-icon-btn"
              onClick={() => geoLookup.open()}
              title="توقيت العميل وأوقات الاتصال"
              aria-label="توقيت العميل وأوقات الاتصال"
            >
              <Clock size={19} strokeWidth={1.85} aria-hidden="true" />
            </button>

            <NotificationsBell />

            <div style={{ position: 'relative' }}>
              <button
                ref={createTriggerRef}
                type="button"
                className="header-create-btn"
                onClick={() => setCreateMenuOpen((v) => !v)}
                aria-expanded={createMenuOpen}
                aria-haspopup="menu"
                aria-label="إنشاء جديد"
                title="إنشاء جديد"
              >
                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                <span className="header-create-btn-label">إنشاء</span>
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  className="header-create-btn-caret"
                  aria-hidden="true"
                />
              </button>

              {createMenuOpen
                ? createPortal(
                    <div
                      ref={createMenuRef}
                      className="dropdown-menu header-create-menu"
                      role="menu"
                      aria-label="إنشاء جديد"
                      style={{
                        position: 'fixed',
                        top: createMenuPos.top,
                        left: createMenuPos.left,
                        zIndex: 1300,
                      }}
                    >
                      <button
                        type="button"
                        className="header-create-menu-item"
                        role="menuitem"
                        onClick={() => {
                          setCreateMenuOpen(false);
                          navigate('/orders/new');
                        }}
                      >
                        <span className="header-create-menu-icon is-order" aria-hidden="true">
                          <ReceiptText size={16} strokeWidth={1.9} />
                        </span>
                        <span className="header-create-menu-text">
                          <span className="header-create-menu-title">طلب جديد</span>
                          <span className="header-create-menu-desc">
                            بيع خدمة أو أكثر لعميل
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        className="header-create-menu-item"
                        role="menuitem"
                        onClick={() => {
                          setCreateMenuOpen(false);
                          navigate('/leads?action=new');
                        }}
                      >
                        <span className="header-create-menu-icon is-lead" aria-hidden="true">
                          <Tag size={16} strokeWidth={1.9} />
                        </span>
                        <span className="header-create-menu-text">
                          <span className="header-create-menu-title">عميل محتمل</span>
                          <span className="header-create-menu-desc">
                            تسجيل عميل جديد للمتابعة والبيع
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        className="header-create-menu-item"
                        role="menuitem"
                        onClick={() => {
                          setCreateMenuOpen(false);
                          navigate('/tasks?action=new');
                        }}
                      >
                        <span className="header-create-menu-icon is-lead" aria-hidden="true">
                          <ListChecks size={16} strokeWidth={1.9} />
                        </span>
                        <span className="header-create-menu-text">
                          <span className="header-create-menu-title">مهمة</span>
                          <span className="header-create-menu-desc">
                            تذكير لك بموعد أو عمل
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        className="header-create-menu-item"
                        role="menuitem"
                        onClick={() => {
                          setCreateMenuOpen(false);
                          navigate('/inbox?action=new');
                        }}
                      >
                        <span className="header-create-menu-icon is-inbox" aria-hidden="true">
                          <MessageSquare size={16} strokeWidth={1.9} />
                        </span>
                        <span className="header-create-menu-text">
                          <span className="header-create-menu-title">محادثة جديدة</span>
                          <span className="header-create-menu-desc">
                            بدء محادثة واتساب مع عميل
                          </span>
                        </span>
                      </button>
                    </div>,
                    document.body,
                  )
                : null}
            </div>
          </div>
        </header>

        <main className="shell-content">
          {location.pathname !== '/announcements' && <AnnouncementBanner />}
          {hasNoDomains && (
            <div className="domain-notice">
              <Alert tone="warning">
                {isAdmin ? (
                  <>
                    لا توجد مجالات بعد. أضف أول مجال وخدماته من{' '}
                    <Link to="/settings?tab=domains">الإعدادات ← المجالات</Link>.
                  </>
                ) : (
                  'لم يُضف حسابك إلى أي مجال بعد. تواصل مع مدير النظام.'
                )}
              </Alert>
            </div>
          )}
          {domainStatus !== 'idle' && children}
        </main>
      </div>

      {/* Real-time Lead Follow-up Reminder Toast */}
      {realtime.activeLeadReminder
        ? createPortal(
            <div className="lead-reminder-toast" role="alert" dir="rtl">
              <div className="lead-reminder-toast-head">
                <span className="lead-reminder-toast-icon" aria-hidden="true">
                  <AlarmClock size={18} />
                </span>
                <div className="lead-reminder-toast-meta">
                  <div className="lead-reminder-toast-kicker">موعد متابعة مستحق الآن</div>
                  <div className="lead-reminder-toast-name">
                    {realtime.activeLeadReminder.customer_name}
                  </div>
                  {realtime.activeLeadReminder.reminder_note ? (
                    <div className="lead-reminder-toast-note">
                      {realtime.activeLeadReminder.reminder_note}
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="header-ghost-icon-btn"
                  style={{ width: 28, height: 28 }}
                  aria-label="إغلاق"
                  onClick={realtime.dismissLeadReminder}
                >
                  <X size={15} />
                </button>
              </div>
              <div className="lead-reminder-toast-actions">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const id = realtime.activeLeadReminder?.lead_id;
                    realtime.dismissLeadReminder();
                    navigate(id ? `/leads?leadId=${encodeURIComponent(id)}` : '/leads');
                  }}
                >
                  فتح العميل
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={realtime.reminderBusy}
                  onClick={() => void realtime.snoozeActiveReminder(30)}
                >
                  تأجيل 30 د
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={realtime.reminderBusy}
                  onClick={() => void realtime.completeActiveReminder()}
                >
                  تمت المتابعة
                </Button>
              </div>
            </div>,
            document.body,
          )
        : null}

      {/* User profile dialog */}
      {profileModalOpen
        ? createPortal(
            <div
              className="modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setProfileModalOpen(false);
              }}
            >
              <div
                className="modal-card"
                role="dialog"
                aria-modal="true"
                aria-label="الملف الشخصي"
                style={{ maxWidth: 420 }}
              >
                <div className="modal-header">
                  <h2 className="modal-title">الملف الشخصي</h2>
                  <button
                    type="button"
                    className="header-ghost-icon-btn"
                    style={{ width: 34, height: 34 }}
                    aria-label="إغلاق"
                    onClick={() => setProfileModalOpen(false)}
                  >
                    <X size={18} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>

                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span className="shell-user-avatar-wrap">
                      <Avatar name={user?.name || 'مستخدم النظام'} size="md" colorful />
                      <span className="shell-user-presence" aria-hidden="true" />
                    </span>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--brand-navy)' }}>
                        {user?.name || 'مستخدم النظام'}
                      </div>
                      <div style={{ fontSize: 13, color: 'var(--stripe-ink-muted)' }}>
                        {user?.email || '—'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--brand-navy)', marginTop: 2 }}>
                        {userRoleLabel}
                      </div>
                    </div>
                  </div>
                  {isAdmin && <GoogleCalendarCard />}
                </div>

                <div className="modal-footer">
                  {canManageTeam ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setProfileModalOpen(false);
                        navigate('/settings?tab=team');
                      }}
                    >
                      إعدادات الفريق
                    </Button>
                  ) : null}
                  <Button variant="primary" onClick={() => setProfileModalOpen(false)}>
                    إغلاق
                  </Button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
