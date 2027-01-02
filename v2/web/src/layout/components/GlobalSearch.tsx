import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  MessageSquare,
  ReceiptText,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { getConversations, type ConversationItem } from '../../core/api/inbox.api';
import { getLeads, type LeadItem } from '../../core/api/leads.api';
import { getOrders, type OrderItem } from '../../core/api/orders.api';
import { formatMoney, formatPhoneNumber, normalizeDigits } from '../../core/utils/format';

type SearchScope = 'all' | 'leads' | 'orders' | 'inbox';

interface FlatResult {
  id: string;
  type: 'lead' | 'order' | 'inbox';
  title: string;
  subtitle: string;
  badge?: string;
  url: string;
}

/** One list for each user: several people may use the same browser. */
const recentKey = (userId = '') => `hala_recent_searches:${userId}`;
const MAX_RECENT = 5;

const QUICK_FILTERS: Array<{
  id: Exclude<SearchScope, 'all'>;
  label: string;
  route: string;
  icon: typeof Users;
}> = [
  { id: 'leads', label: 'عملاء', route: '/leads', icon: Users },
  { id: 'orders', label: 'طلبات', route: '/orders', icon: ReceiptText },
  { id: 'inbox', label: 'محادثات', route: '/inbox', icon: MessageSquare },
];

function readRecentSearches(userId?: string): string[] {
  try {
    const raw = localStorage.getItem(recentKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

function writeRecentSearches(userId: string | undefined, items: string[]) {
  try {
    localStorage.setItem(recentKey(userId), JSON.stringify(items.slice(0, MAX_RECENT)));
  } catch {
    // ignore storage errors
  }
}

function detectIsMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    '';
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

export function GlobalSearch() {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  const [isMac] = useState(detectIsMac);
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const userId = useAuth().user?.id;
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readRecentSearches(userId));

  const [loading, setLoading] = useState(false);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);

  const isPanelOpen = desktopOpen || mobileOpen;

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((item) => item !== clean)].slice(0, MAX_RECENT);
      writeRecentSearches(userId, next);
      return next;
    });
  }, [userId]);

  const removeRecentSearch = useCallback((term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== term);
      writeRecentSearches(userId, next);
      return next;
    });
  }, [userId]);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
    writeRecentSearches(userId, []);
  }, [userId]);

  const closeAll = useCallback(() => {
    setDesktopOpen(false);
    setMobileOpen(false);
    setActiveIndex(-1);
  }, []);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
        if (isMobile) {
          setMobileOpen(true);
          window.setTimeout(() => mobileInputRef.current?.focus(), 20);
        } else {
          setDesktopOpen(true);
          window.setTimeout(() => {
            desktopInputRef.current?.focus();
            desktopInputRef.current?.select();
          }, 10);
        }
      } else if (e.key === 'Escape' && isPanelOpen) {
        e.preventDefault();
        closeAll();
        desktopInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeAll, isPanelOpen]);

  // Close desktop dropdown on outside click or focus leaving container
  useEffect(() => {
    if (!desktopOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDesktopOpen(false);
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDesktopOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [desktopOpen]);

  const { version: domainVersion } = useDomains();

  // Debounced search fetch
  useEffect(() => {
    const trimmed = query.trim();
    if (!isPanelOpen || trimmed.length < 2) {
      setLeads([]);
      setOrders([]);
      setConversations([]);
      setLoading(false);
      setActiveIndex(-1);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const timer = window.setTimeout(async () => {
      try {
        const needle = normalizeDigits(trimmed).toLowerCase();
        const phoneNeedle = needle.replace(/\D/g, '');

        const [rawLeads, rawOrders, rawConvs] = await Promise.all([
          scope === 'all' || scope === 'leads' ? getLeads().catch(() => []) : Promise.resolve([]),
          scope === 'all' || scope === 'orders' ? getOrders().catch(() => []) : Promise.resolve([]),
          scope === 'all' || scope === 'inbox' ? getConversations().catch(() => []) : Promise.resolve([]),
        ]);

        if (cancelled) return;

        const matchText = (val: string | undefined | null) =>
          (val || '').toLowerCase().includes(needle);
        const matchPhone = (val: string | undefined | null) => {
          if (!phoneNeedle) return false;
          const digits = normalizeDigits(val || '').replace(/\D/g, '');
          return digits.includes(phoneNeedle);
        };

        setLeads(
          rawLeads
            .filter(
              (l) =>
                matchText(l.name) ||
                matchText(l.location) ||
                matchText(l.repName) ||
                matchPhone(l.phone),
            )
            .slice(0, 6),
        );
        setOrders(
          rawOrders
            .filter(
              (o) =>
                matchText(o.orderNumber) ||
                matchText(o.customerName) ||
                matchText(o.servicesLabel) ||
                matchPhone(o.phone),
            )
            .slice(0, 6),
        );
        setConversations(
          rawConvs
            .filter(
              (c) =>
                matchText(c.contactName) ||
                matchText(c.lastMessage) ||
                matchPhone(c.phone),
            )
            .slice(0, 5),
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
          setActiveIndex(-1);
        }
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isPanelOpen, query, scope, domainVersion]);

  const flatResults = useMemo<FlatResult[]>(() => {
    const items: FlatResult[] = [];
    for (const l of leads) {
      items.push({
        id: `lead-${l.id}`,
        type: 'lead',
        title: l.name,
        subtitle: formatPhoneNumber(l.phone),
        badge: l.repName || undefined,
        url: `/leads?leadId=${encodeURIComponent(l.id)}`,
      });
    }
    for (const o of orders) {
      items.push({
        id: `order-${o.id}`,
        type: 'order',
        title: `${o.customerName} (${o.orderNumber})`,
        subtitle: `${o.servicesLabel} · ${formatMoney(o.totalAmount, true, o.currency)}`,
        badge: o.statusLabel,
        url: `/orders/${encodeURIComponent(o.id)}`,
      });
    }
    for (const c of conversations) {
      items.push({
        id: `inbox-${c.id}`,
        type: 'inbox',
        title: c.contactName || formatPhoneNumber(c.phone),
        subtitle: c.lastMessage || formatPhoneNumber(c.phone),
        badge: 'واتساب',
        url: '/inbox',
      });
    }
    return items;
  }, [conversations, leads, orders]);

  const handleSelectResult = useCallback(
    (item: FlatResult) => {
      saveRecentSearch(query);
      closeAll();
      desktopInputRef.current?.blur();
      navigate(item.url);
    },
    [closeAll, navigate, query, saveRecentSearch],
  );

  const handleSelectRecent = useCallback((term: string) => {
    setQuery(term);
    setActiveIndex(-1);
    window.setTimeout(() => {
      desktopInputRef.current?.focus();
      mobileInputRef.current?.focus();
    }, 10);
  }, []);

  const handleQuickFilterClick = useCallback((filterId: Exclude<SearchScope, 'all'>) => {
    setScope((prev) => (prev === filterId ? 'all' : filterId));
    window.setTimeout(() => {
      desktopInputRef.current?.focus();
      mobileInputRef.current?.focus();
    }, 10);
  }, []);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      if (flatResults.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % flatResults.length);
      }
    } else if (e.key === 'ArrowUp') {
      if (flatResults.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? flatResults.length - 1 : prev - 1));
      }
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0 && flatResults[activeIndex]) {
        e.preventDefault();
        handleSelectResult(flatResults[activeIndex]);
      } else if (flatResults.length === 1) {
        e.preventDefault();
        handleSelectResult(flatResults[0]);
      } else if (query.trim().length >= 2) {
        saveRecentSearch(query);
      }
    }
  };

  const trimmedQuery = query.trim();
  const hasMinChars = trimmedQuery.length >= 2;
  const activeScopeMeta = QUICK_FILTERS.find((f) => f.id === scope) || null;

  const renderPanelBody = () => {
    if (!hasMinChars) {
      return (
        <div className="header-search-empty-state">
          <div className="header-search-section">
            <div className="header-search-section-head">
              <span>تصفية سريعة</span>
              {scope !== 'all' ? (
                <button
                  type="button"
                  className="header-search-clear-link"
                  onClick={() => setScope('all')}
                >
                  عرض الكل
                </button>
              ) : null}
            </div>
            <div className="header-search-filters-row">
              {QUICK_FILTERS.map((filter) => {
                const Icon = filter.icon;
                const isSelected = scope === filter.id;
                return (
                  <button
                    key={filter.id}
                    type="button"
                    className={`header-search-filter-chip ${isSelected ? 'is-active' : ''}`}
                    onClick={() => handleQuickFilterClick(filter.id)}
                  >
                    <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
                    <span>{filter.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="header-search-section">
            <div className="header-search-section-head">
              <span>عمليات البحث الأخيرة</span>
              {recentSearches.length > 0 ? (
                <button
                  type="button"
                  className="header-search-clear-link"
                  onClick={clearRecentSearches}
                >
                  مسح
                </button>
              ) : null}
            </div>

            {recentSearches.length === 0 ? (
              <p className="header-search-hint-text">
                لا توجد عمليات بحث سابقة. اكتب حرفين على الأقل للبحث بالاسم، رقم الهاتف، أو رقم الطلب.
              </p>
            ) : (
              <div className="header-search-recent-list">
                {recentSearches.map((term) => (
                  <div key={term} className="header-search-recent-row">
                    <button
                      type="button"
                      className="header-search-recent-btn"
                      onClick={() => handleSelectRecent(term)}
                    >
                      <Clock size={14} strokeWidth={1.8} aria-hidden="true" />
                      <span>{term}</span>
                    </button>
                    <button
                      type="button"
                      className="header-search-recent-remove"
                      aria-label={`حذف ${term}`}
                      onClick={() => removeRecentSearch(term)}
                    >
                      <X size={13} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (loading) {
      return <div className="header-search-status">جاري البحث...</div>;
    }

    if (flatResults.length === 0) {
      return (
        <div className="header-search-status">
          لا توجد نتائج مطابقة لـ «{trimmedQuery}»
        </div>
      );
    }

    let runningIndex = 0;

    return (
      <div className="global-search-body">
        {leads.length > 0 ? (
          <div>
            <div className="global-search-group-title">العملاء المحتملون ({leads.length})</div>
            {leads.map((l) => {
              const idx = runningIndex++;
              const item = flatResults[idx];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`global-search-item ${activeIndex === idx ? 'is-focused' : ''}`}
                  onClick={() => handleSelectResult(item)}
                >
                  <span className="global-search-item-icon is-lead" aria-hidden="true">
                    <Users size={15} strokeWidth={1.85} />
                  </span>
                  <span className="global-search-item-main">
                    <span className="global-search-item-title">{l.name}</span>
                    <span className="global-search-item-sub" dir="ltr">
                      {formatPhoneNumber(l.phone)}
                    </span>
                  </span>
                  {l.repName ? <span className="global-search-item-meta">{l.repName}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {orders.length > 0 ? (
          <div>
            <div className="global-search-group-title">الطلبات ({orders.length})</div>
            {orders.map((o) => {
              const idx = runningIndex++;
              const item = flatResults[idx];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`global-search-item ${activeIndex === idx ? 'is-focused' : ''}`}
                  onClick={() => handleSelectResult(item)}
                >
                  <span className="global-search-item-icon is-order" aria-hidden="true">
                    <ReceiptText size={15} strokeWidth={1.85} />
                  </span>
                  <span className="global-search-item-main">
                    <span className="global-search-item-title">
                      {o.customerName}{' '}
                      <span dir="ltr" className="global-search-order-num">
                        {o.orderNumber}
                      </span>
                    </span>
                    <span className="global-search-item-sub">
                      {o.servicesLabel} · {formatMoney(o.totalAmount, true, o.currency)}
                    </span>
                  </span>
                  <span className="global-search-item-meta">{o.statusLabel}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {conversations.length > 0 ? (
          <div>
            <div className="global-search-group-title">المحادثات ({conversations.length})</div>
            {conversations.map((c) => {
              const idx = runningIndex++;
              const item = flatResults[idx];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`global-search-item ${activeIndex === idx ? 'is-focused' : ''}`}
                  onClick={() => handleSelectResult(item)}
                >
                  <span className="global-search-item-icon is-inbox" aria-hidden="true">
                    <MessageSquare size={15} strokeWidth={1.85} />
                  </span>
                  <span className="global-search-item-main">
                    <span className="global-search-item-title">
                      {c.contactName || formatPhoneNumber(c.phone)}
                    </span>
                    <span className="global-search-item-sub">{c.lastMessage}</span>
                  </span>
                  <span className="global-search-item-meta">
                    واتساب
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {/* Desktop search box + anchored focus panel */}
      <div className="header-search-wrap" ref={containerRef}>
        <div
          className={`header-search-box ${desktopOpen ? 'is-open' : ''}`}
          onClick={() => {
            setDesktopOpen(true);
            desktopInputRef.current?.focus();
          }}
        >
          <Search
            size={16}
            strokeWidth={1.85}
            className="header-search-icon"
            aria-hidden="true"
          />

          {activeScopeMeta ? (
            <span className="header-search-scope-pill">
              <span>{activeScopeMeta.label}</span>
              <button
                type="button"
                aria-label="إلغاء التصفية"
                onClick={(e) => {
                  e.stopPropagation();
                  setScope('all');
                  desktopInputRef.current?.focus();
                }}
              >
                <X size={12} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </span>
          ) : null}

          <input
            ref={desktopInputRef}
            type="search"
            className="header-search-field"
            value={query}
            onFocus={() => setDesktopOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!desktopOpen) setDesktopOpen(true);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="بحث بالاسم، الهاتف، أو الطلب..."
            aria-label="بحث عام"
            aria-expanded={desktopOpen}
          />

          {query ? (
            <button
              type="button"
              className="header-search-clear-btn"
              aria-label="مسح البحث"
              onClick={(e) => {
                e.stopPropagation();
                setQuery('');
                desktopInputRef.current?.focus();
              }}
            >
              <X size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : (
            <kbd className="header-search-kbd" dir="ltr">
              {isMac ? '⌘ K' : 'Ctrl K'}
            </kbd>
          )}
        </div>

        {desktopOpen ? (
          <div className="header-search-popover" role="region" aria-label="نتائج وتصفية البحث">
            {renderPanelBody()}
          </div>
        ) : null}
      </div>

      {/* Mobile collapsed icon trigger (< 1024px) */}
      <button
        type="button"
        className="header-ghost-icon-btn header-search-mobile-btn"
        aria-label="بحث"
        title="بحث"
        onClick={() => {
          setMobileOpen(true);
          window.setTimeout(() => mobileInputRef.current?.focus(), 20);
        }}
      >
        <Search size={19} strokeWidth={1.85} aria-hidden="true" />
      </button>

      {/* Mobile expanded search modal */}
      {mobileOpen
        ? createPortal(
            <div
              className="modal-backdrop"
              style={{ alignItems: 'flex-start', paddingTop: '64px' }}
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                  setMobileOpen(false);
                }
              }}
            >
              <div
                className="global-search-modal"
                role="dialog"
                aria-modal="true"
                aria-label="بحث عام"
              >
                <div className="global-search-input-row">
                  <Search size={18} strokeWidth={1.85} style={{ color: 'var(--stripe-ink-muted)' }} />
                  {activeScopeMeta ? (
                    <span className="header-search-scope-pill">
                      <span>{activeScopeMeta.label}</span>
                      <button
                        type="button"
                        aria-label="إلغاء التصفية"
                        onClick={() => setScope('all')}
                      >
                        <X size={12} strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    </span>
                  ) : null}
                  <input
                    ref={mobileInputRef}
                    type="search"
                    className="global-search-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={handleInputKeyDown}
                    placeholder="بحث بالاسم، الهاتف، أو الطلب..."
                    autoFocus
                  />
                  <button
                    type="button"
                    className="header-ghost-icon-btn"
                    style={{ width: 32, height: 32 }}
                    aria-label="إغلاق البحث"
                    onClick={() => setMobileOpen(false)}
                  >
                    <X size={17} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
                {renderPanelBody()}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
