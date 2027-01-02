import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCheck,
  Clock,
  Copy,
  ExternalLink,
  Info,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Send,
  UserPlus,
  UserRound,
  Mail,
} from 'lucide-react';
import {
  getConversations,
  getMessageFile,
  getMessages,
  getWhatsAppLabels,
  mapRawMessage,
  markConversationAsRead,
  mergeRawConversation,
  sendConversationFile,
  sendConversationMessage,
  startConversation,
  type ConversationItem,
  type MessageItem,
  type RawConversation,
  type RawMessage,
} from '../../core/api/inbox.api';
import { apiErrorMessage } from '../../core/api/client';
import { getWhatsAppAccounts, type WhatsAppAccountItem } from '../../core/api/settings.api';
import {
  INBOX_CONV_UPDATED_EVENT,
  INBOX_MSG_STATUS_EVENT,
  INBOX_MSG_UPDATED_EVENT,
  INBOX_NEW_MESSAGE_EVENT,
  WHATSAPP_LABELS_EVENT,
} from '../../core/context/RealtimeContext';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { useGeoLookup } from '../../core/context/GeoLookupContext';
import { DomainChip } from '../domains/DomainChip';
import { ServiceMessageModal, useExplainedServices } from '../domains/ServiceInfo';
import { AiSuggestionBar } from './components/AiSuggestionBar';
import { AssigneeModal } from './AssigneeModal';
import { LeadFromConversationModal } from './LeadFromConversationModal';
import { ComposerFiles } from './components/ComposerFiles';
import { MessageMedia } from './components/MessageMedia';
import { company } from '../../core/utils/company';
import { countryName, findCountry } from '../../core/utils/countries';
import { conversationsWithLabel, labelColor, labelOptions, labelsByConversation, type WhatsAppLabel } from '../../core/utils/labels';
import { isLinked } from '../../core/utils/whatsapp';
import {
  formatArabicDateTime,
  formatArabicTime,
  formatChatDateSeparator,
  formatInboxRelativeTime,
  formatPhoneNumber,
  getLocalDateKey,
  matchesPhone,
  normalizeSearchText,
  whatsAppUrl,
} from '../../core/utils/format';
import {
  broadcastInboxUnreadCount,
  computeConversationUnreadCount,
  computeTotalInboxUnread,
  isAssignedAs,
  isNamedInboxContact,
  MINE,
  UNASSIGNED,
  isSameSenderAsPrevious,
  markConversationReadInMap,
  messageSnippet,
  orderedMessages,
  parseActivityTimestamp,
  readInboxReadMap,
  sortConversationsByActivity,
  waitingConversations,
} from '../../core/utils/inbox';
import {
  ActionMenu,
  Alert,
  Avatar,
  Button,
  Modal,
  SearchField,
  Select,
  TextArea,
  TextField,
} from '../../ui';
import { CustomerEmailsModal } from '../emails/CustomerEmailsModal';

const POLL_INTERVAL_MS = 20_000;

function IconTooltipWrap({
  label,
  placement = 'bottom',
  align = 'end',
  children,
}: {
  label: ReactNode;
  placement?: 'top' | 'bottom';
  align?: 'end' | 'center';
  children: ReactNode;
}) {
  return (
    <span className={`inbox-tooltip-wrap is-${placement} align-${align}`}>
      {children}
      <span className="inbox-tooltip-bubble" role="tooltip">
        {label}
      </span>
    </span>
  );
}

function LabelDots({ labels, showNames }: { labels?: WhatsAppLabel[]; showNames?: boolean }) {
  if (!labels?.length) return null;
  return (
    <span className={`inbox-labels ${showNames ? 'has-names' : ''}`} title={labels.map(({ name }) => name).join('، ')}>
      {labels.map(({ id, name, color }) => (
        <span key={id} className="inbox-label">
          <span className="inbox-label-dot" style={{ backgroundColor: labelColor(color) }} aria-hidden="true" />
          <span className={showNames ? undefined : 'sr-only'} dir="auto">{name}</span>
        </span>
      ))}
    </span>
  );
}

const withMessage = (list: MessageItem[] | undefined, message: MessageItem) => orderedMessages(list || [], message);

/** Everything about a message that can change after it was shown. */
const stateOf = (messages: MessageItem[]) => messages.map(({ id, status, mediaState }) => `${id}${status}${mediaState}`).join();

function AvatarWithChannel({ name, size }: { name: string; size: 'sm' | 'md' }) {
  return (
    <span className={`inbox-avatar-wrap is-${size}`}>
      <Avatar name={name} size={size} colorful />
      <span
        className="inbox-channel-corner is-wa"
        role="img"
        aria-label="واتساب"
        title="واتساب"
      >
        <svg viewBox="0 0 24 24" width={size === 'md' ? 9 : 8} height={size === 'md' ? 9 : 8} fill="currentColor" aria-hidden="true">
          <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.79 14.01c-.24.68-1.41 1.3-1.95 1.38-.51.08-1.15.11-1.85-.11-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.91-4.29-5.06-4.49-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.3.59-.38.79-.38.2 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.83 2.02.9 2.17.07.15.12.32.02.52-.1.2-.15.32-.3.5-.15.18-.31.4-.45.54-.15.15-.3.31-.13.61.17.3.77 1.27 1.65 2.05 1.13 1.01 2.09 1.32 2.39 1.47.3.15.48.13.66-.08.18-.2.76-.88.96-1.18.2-.3.41-.25.68-.15.28.1 1.76.83 2.06.98.3.15.5.23.58.35.08.13.08.73-.16 1.41z" />
        </svg>
      </span>
    </span>
  );
}

export function InboxPage() {
  const {
    selectedId: domainId,
    version: domainVersion,
    active: activeDomains,
    defaultId: defaultDomainId,
    hasSeveral: hasSeveralDomains,
    nameOf: domainNameOf,
    select: selectDomain,
  } = useDomains();
  const geoLookup = useGeoLookup();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messagesMap, setMessagesMap] = useState<Record<string, MessageItem[]>>({});
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, string>>({});

  const [accounts, setAccounts] = useState<WhatsAppAccountItem[]>([]);
  const [accountFilter, setAccountFilter] = useState('all');
  const [labels, setLabels] = useState<WhatsAppLabel[]>([]);
  const [labelFilter, setLabelFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [waitingOnly, setWaitingOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [readAtMap, setReadAtMap] = useState<Record<string, number>>(() => readInboxReadMap());
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [isMessagesScrolling, setIsMessagesScrolling] = useState(false);
  const [hasNewWhileScrolledUp, setHasNewWhileScrolledUp] = useState(false);

  // New chat modal
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [emailsFor, setEmailsFor] = useState<ConversationItem | null>(null);
  const [assigneeFor, setAssigneeFor] = useState<ConversationItem | null>(null);
  const [leadFor, setLeadFor] = useState<ConversationItem | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [newName, setNewName] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [creatingChat, setCreatingChat] = useState(false);
  const [newAccountId, setNewAccountId] = useState('');
  const [newChatError, setNewChatError] = useState<string | null>(null);

  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);
  const prevThreadMetaRef = useRef<{
    convId: string | null;
    count: number;
    lastId: string | null;
  }>({ convId: null, count: 0, lastId: null });
  const scrollTimerRef = useRef<number | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [explainingFor, setExplainingFor] = useState<string | null>(null);
  const activeConversationRef = useRef<ConversationItem | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2500);
  };

  const loadConversations = useCallback(async (preserveActive = true, silent = false) => {
    if (!silent) {
      setLoadingList(true);
      setError(null);
    }
    try {
      const list = await getConversations();
      setConversations(list);
      setConnectionError(false);
      setActiveId((prev) => {
        // Nothing opens by itself: opening a conversation marks it as read.
        return preserveActive && prev && list.some((c) => c.id === prev) ? prev : null;
      });
    } catch {
      if (silent) {
        setConnectionError(true);
      } else {
        setError('تعذر تحميل المحادثات، حاول مرة أخرى.');
      }
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    setAccountFilter('all');
    setLabelFilter('all');
    setAssigneeFilter('all');
    void loadConversations();
    getWhatsAppAccounts()
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }, [loadConversations, domainVersion]);

  // Labels name conversations, so they are read again when a new one appears.
  const conversationCount = conversations.length;
  useEffect(() => {
    let isCurrent = true;
    const load = () => {
      getWhatsAppLabels()
        .then((list) => isCurrent && setLabels(list))
        .catch(() => {});
    };
    load();
    window.addEventListener(WHATSAPP_LABELS_EVENT, load);
    return () => {
      isCurrent = false;
      window.removeEventListener(WHATSAPP_LABELS_EVENT, load);
    };
  }, [conversationCount, domainVersion]);

  // Handle deep links: ?phone=..., ?conversationId=..., ?action=new
  useEffect(() => {
    const phoneParam = searchParams.get('phone');
    const convParam = searchParams.get('conversationId');
    const actionParam = searchParams.get('action');

    if (actionParam === 'new') {
      setNewChatOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
      return;
    }

    if (convParam && conversations.some((c) => c.id === convParam)) {
      setActiveId(convParam);
      setMobileShowThread(true);
      const next = new URLSearchParams(searchParams);
      next.delete('conversationId');
      setSearchParams(next, { replace: true });
      return;
    }

    // The link may lead to a conversation of another domain than the chosen one.
    if (convParam && !loadingList && domainId) {
      selectDomain(null);
      return;
    }

    if (phoneParam && !loadingList) {
      const matched = conversations.find((c) => matchesPhone(c.phone, phoneParam));
      if (matched) {
        setActiveId(matched.id);
        setMobileShowThread(true);
      } else {
        setNewPhone(phoneParam);
        setNewChatOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete('phone');
      setSearchParams(next, { replace: true });
    }
  }, [conversations, loadingList, searchParams, setSearchParams, domainId, selectDomain]);

  // Real-time Socket.IO event listeners from shared RealtimeContext
  useEffect(() => {
    const onNewMessage = (e: Event) => {
      const raw = (e as CustomEvent<RawMessage & { ai_suggestion?: string }>).detail;
      if (!raw?.conversation_id) return;
      if (domainId && raw.domain_id !== domainId) return;
      const convId = String(raw.conversation_id);
      const mapped = mapRawMessage(raw);

      setMessagesMap((prev) => ({ ...prev, [convId]: withMessage(prev[convId], mapped) }));

      if (typeof raw.ai_suggestion === 'string' && raw.ai_suggestion.trim()) {
        setAiSuggestions((prev) => ({ ...prev, [convId]: raw.ai_suggestion!.trim() }));
      }

      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === convId);
        if (idx === -1) {
          void loadConversations(true, true);
          return prev;
        }
        const isCurrentlyOpen = activeConversationRef.current?.id === convId;
        const updated = prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                lastMessage: messageSnippet(mapped.contentType, mapped.content),
                lastMessageAt: mapped.createdAt || new Date().toISOString(),
                timeLabel: 'الآن',
                lastMessageDirection: mapped.direction,
                waitingSince: mapped.direction === 'incoming' ? c.waitingSince ?? mapped.createdAt : null,
                unreadCountRaw:
                  mapped.direction === 'incoming' && !isCurrentlyOpen
                    ? (c.unreadCountRaw ?? 0) + 1
                    : c.unreadCountRaw,
              }
            : c,
        );
        return sortConversationsByActivity(updated);
      });
    };

    const onConvUpdated = (e: Event) => {
      const raw = (e as CustomEvent<RawConversation>).detail;
      if (!raw?.id) return;
      if (domainId && raw.domain_id !== domainId) return;
      setConversations((prev) => {
        const next = mergeRawConversation(prev.find((c) => c.id === raw.id), raw);
        return sortConversationsByActivity([next, ...prev.filter((c) => c.id !== next.id)]);
      });
    };

    const onMsgStatus = (e: Event) => {
      const data = (e as CustomEvent<{
        messageId?: string;
        whatsappMessageId?: string;
        conversationId?: string;
        status?: string;
        error?: string;
      }>).detail;
      if (!data?.status) return;
      const nextStatus = String(data.status).toLowerCase();
      setMessagesMap((prev) => {
        const convIds = data.conversationId ? [String(data.conversationId)] : Object.keys(prev);
        let changed = false;
        const next = { ...prev };
        for (const cid of convIds) {
          const list = next[cid];
          if (!list) continue;
          const updatedList = list.map((m) => {
            if (m.id === data.messageId || m.id === data.whatsappMessageId) {
              changed = true;
              return { ...m, status: nextStatus, error: data.error || null };
            }
            return m;
          });
          if (changed) next[cid] = updatedList;
        }
        return changed ? next : prev;
      });
      // The customer waits again, since when only the server knows.
      if (nextStatus === 'failed') void loadConversations(true, true);
    };

    /** The file of a message has arrived. */
    const onMsgUpdated = (e: Event) => {
      const raw = (e as CustomEvent<RawMessage>).detail;
      if (!raw?.id) return;
      const next = mapRawMessage(raw);
      setMessagesMap((prev) => {
        const list = prev[next.conversationId];
        return list ? { ...prev, [next.conversationId]: list.map((m) => (m.id === next.id ? next : m)) } : prev;
      });
    };

    window.addEventListener(INBOX_MSG_UPDATED_EVENT, onMsgUpdated);
    window.addEventListener(INBOX_NEW_MESSAGE_EVENT, onNewMessage);
    window.addEventListener(INBOX_CONV_UPDATED_EVENT, onConvUpdated);
    window.addEventListener(INBOX_MSG_STATUS_EVENT, onMsgStatus);
    return () => {
      window.removeEventListener(INBOX_MSG_UPDATED_EVENT, onMsgUpdated);
      window.removeEventListener(INBOX_NEW_MESSAGE_EVENT, onNewMessage);
      window.removeEventListener(INBOX_CONV_UPDATED_EVENT, onConvUpdated);
      window.removeEventListener(INBOX_MSG_STATUS_EVENT, onMsgStatus);
    };
  }, [domainId, loadConversations]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || null,
    [conversations, activeId],
  );
  const explainedServices = useExplainedServices(activeConversation?.domainId);

  useEffect(() => {
    activeConversationRef.current = activeConversation;
  }, [activeConversation]);

  const loadThread = useCallback(async (conv: ConversationItem, silent = false) => {
    if (!silent) setLoadingMessages(true);
    try {
      const msgs = await getMessages(conv.id);
      setConnectionError(false);
      setMessagesMap((prev) => {
        const existing = prev[conv.id] || [];
        // Messages that never reached the server are only here.
        const next = existing.filter(({ clientId }) => clientId).reduce(withMessage, msgs);
        return stateOf(existing) === stateOf(next) && prev[conv.id] ? prev : { ...prev, [conv.id]: next };
      });
    } catch {
      if (silent) {
        setConnectionError(true);
      } else {
        setError('تعذر تحميل رسائل المحادثة.');
      }
    } finally {
      if (!silent) setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (!activeConversation) return;
    loadThread(activeConversation, false);
  }, [activeConversation?.id, loadThread]);

  // Silent 20-second background polling + online/offline tracking
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      loadConversations(true, true);
      if (activeConversationRef.current) {
        loadThread(activeConversationRef.current, true);
      }
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const timer = window.setInterval(() => {
      if (document.hidden || !navigator.onLine) return;
      loadConversations(true, true);
      if (activeConversationRef.current) {
        loadThread(activeConversationRef.current, true);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.clearInterval(timer);
    };
  }, [loadConversations, loadThread]);

  const activeMessages = activeId ? messagesMap[activeId] || [] : [];

  // Mark the open conversation as read automatically when opened or receiving messages
  useEffect(() => {
    if (!activeConversation) return;
    const convId = activeConversation.id;
    const msgAt = activeConversation.lastMessageAt;
    const hasUnread =
      (activeConversation.unreadCountRaw ?? 0) > 0 ||
      (activeConversation.lastMessageDirection === 'incoming' &&
        (readAtMap[convId] || 0) < parseActivityTimestamp(msgAt));

    setReadAtMap((prev) => markConversationReadInMap(prev, convId, msgAt));

    if (hasUnread) {
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadCountRaw: 0 } : c)),
      );
      markConversationAsRead(convId).catch(() => {});
    }
  }, [activeConversation?.id, activeConversation?.lastMessageAt, activeConversation?.unreadCountRaw, activeMessages.length]);

  const unreadByConv = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of conversations) {
      map[c.id] = computeConversationUnreadCount(c, readAtMap);
    }
    return map;
  }, [conversations, readAtMap]);

  const totalUnreadCount = useMemo(
    () => computeTotalInboxUnread(conversations, readAtMap),
    [conversations, readAtMap],
  );

  useEffect(() => {
    broadcastInboxUnreadCount(totalUnreadCount);
  }, [totalUnreadCount]);

  // Reset scroll tracking when switching conversation
  useEffect(() => {
    setHasNewWhileScrolledUp(false);
    isAtBottomRef.current = true;
  }, [activeId]);

  // Scroll to bottom on thread open, or show floating button when scrolled up & new message arrives
  useEffect(() => {
    const lastId = activeMessages[activeMessages.length - 1]?.id ?? null;
    const prev = prevThreadMetaRef.current;

    if (prev.convId !== activeId || (prev.count === 0 && activeMessages.length > 0)) {
      if (activeMessages.length > 0) {
        const scroller = messagesScrollRef.current;
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight;
        } else {
          messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
        }
        isAtBottomRef.current = true;
        setHasNewWhileScrolledUp(false);
      }
    } else if (
      activeMessages.length > prev.count ||
      (lastId && lastId !== prev.lastId)
    ) {
      const latestMsg = activeMessages[activeMessages.length - 1];
      if (latestMsg?.direction === 'outgoing' || isAtBottomRef.current) {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        isAtBottomRef.current = true;
        setHasNewWhileScrolledUp(false);
      } else {
        setHasNewWhileScrolledUp(true);
      }
    }

    prevThreadMetaRef.current = {
      convId: activeId,
      count: activeMessages.length,
      lastId,
    };
  }, [activeMessages, activeId]);

  /** An image takes up its room only once it is loaded. */
  const stayAtBottom = () => {
    const scroller = messagesScrollRef.current;
    if (scroller && isAtBottomRef.current) scroller.scrollTop = scroller.scrollHeight;
  };

  const scrollToLatestMessage = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    isAtBottomRef.current = true;
    setHasNewWhileScrolledUp(false);
  };

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const computed = getComputedStyle(el);
    const lineHeight = parseFloat(computed.lineHeight) || 21;
    const paddingBlock =
      (parseFloat(computed.paddingTop) || 9) + (parseFloat(computed.paddingBottom) || 9);
    const maxHeight = Math.ceil(lineHeight * 6 + paddingBlock);
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [draft, activeId]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  const handleMessagesScroll = () => {
    const el = messagesScrollRef.current;
    if (el) {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 56;
      isAtBottomRef.current = atBottom;
      if (atBottom) {
        setHasNewWhileScrolledUp(false);
      }
    }

    setIsMessagesScrolling(true);
    if (scrollTimerRef.current) {
      window.clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = window.setTimeout(() => {
      setIsMessagesScrolling(false);
    }, 900);
  };

  const labelChoices = useMemo(
    () => labelOptions(labels, accountFilter === 'all' ? null : accountFilter),
    [labels, accountFilter],
  );
  const labelsOf = useMemo(() => labelsByConversation(labels), [labels]);
  // The chosen label may be gone from the phone, or belong to another number than the chosen one.
  const chosenLabel = labelChoices.some(({ value }) => value === labelFilter) ? labelFilter : 'all';

  const assigneeOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const { assigneeId, assigneeName } of conversations)
      if (assigneeId && assigneeId !== user?.id) names.set(assigneeId, assigneeName || names.get(assigneeId) || 'موظف آخر');
    return [
      { value: 'all', label: 'كل المسؤولين' },
      { value: MINE, label: 'محادثاتي' },
      { value: UNASSIGNED, label: 'بدون مسؤول' },
      ...[...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'ar')),
    ];
  }, [conversations, user?.id]);
  // The chosen employee may have no conversations left.
  const chosenAssignee = assigneeOptions.some(({ value }) => value === assigneeFilter) ? assigneeFilter : 'all';

  const listedConversations = useMemo(() => {
    const labelled = chosenLabel === 'all' ? null : conversationsWithLabel(labels, chosenLabel);
    return conversations.filter(
      (c) =>
        (accountFilter === 'all' || c.whatsappAccountId === accountFilter) &&
        (!labelled || labelled.has(c.id)) &&
        isAssignedAs(c.assigneeId, chosenAssignee, user?.id),
    );
  }, [conversations, accountFilter, labels, chosenLabel, chosenAssignee, user?.id]);
  const waiting = useMemo(() => waitingConversations(listedConversations), [listedConversations]);

  const filteredConversations = useMemo(() => {
    const q = normalizeSearchText(search);
    const sorted = waitingOnly ? waiting : sortConversationsByActivity(listedConversations);
    return sorted.filter((c) => {
      if (unreadOnly && (unreadByConv[c.id] || 0) === 0) return false;
      if (!q) return true;
      return (
        normalizeSearchText(c.contactName).includes(q) ||
        normalizeSearchText(c.lastMessage).includes(q) ||
        matchesPhone(c.phone, search)
      );
    });
  }, [listedConversations, waiting, waitingOnly, unreadOnly, unreadByConv, search]);

  // Numbers of the chosen domain, with those that moved away but still have conversations here.
  const accountOptions = useMemo(() => {
    const used = new Set(conversations.map((c) => c.whatsappAccountId));
    return accounts
      .filter((a) => !domainId || a.domain_id === domainId || used.has(a.id))
      .map((a) => ({ value: a.id, label: a.name }));
  }, [accounts, conversations, domainId]);

  const startableAccounts = useMemo(() => {
    const reachable = new Set(activeDomains.map(({ id }) => id));
    return accounts.filter(
      (a) =>
        isLinked(a) && reachable.has(a.domain_id) && (!domainId || a.domain_id === domainId),
    );
  }, [accounts, activeDomains, domainId]);
  const startAccountId =
    startableAccounts.find(({ id }) => id === newAccountId)?.id ??
    (startableAccounts.length === 1
      ? startableAccounts[0].id
      : startableAccounts.find((a) => a.is_default && a.domain_id === defaultDomainId)?.id) ??
    '';

  const replyAccount = accounts.find(({ id }) => id === activeConversation?.whatsappAccountId);
  const replyAccountName = replyAccount?.name || '';

  const handleSelectConversation = (conv: ConversationItem) => {
    setActiveId(conv.id);
    setMobileShowThread(true);
    setReadAtMap((prev) => markConversationReadInMap(prev, conv.id, conv.lastMessageAt));
  };

  /** Shows the message at once when it fails, so that it can be sent again under the same ID. */
  const deliver = async (conversationId: string, content: string, file?: File, clientId: string = crypto.randomUUID()) => {
    const localId = `local-${clientId}`;
    setSending(true);
    setError(null);
    try {
      const sent = file
        ? await sendConversationFile(conversationId, file, content, clientId)
        : await sendConversationMessage(conversationId, content, clientId);
      setMessagesMap((prev) => ({
        ...prev,
        [conversationId]: withMessage((prev[conversationId] || []).filter(({ id }) => id !== localId), sent),
      }));
      const sentAt = sent.createdAt || new Date().toISOString();
      setConversations((prev) =>
        sortConversationsByActivity(
          prev.map((c) =>
            c.id === conversationId
              ? {
                  ...c,
                  lastMessage: messageSnippet(sent.contentType, sent.content),
                  lastMessageAt: sentAt,
                  timeLabel: 'الآن',
                  lastMessageDirection: 'outgoing',
                  waitingSince: null,
                  unreadCountRaw: 0,
                }
              : c,
          ),
        ),
      );
      setReadAtMap((prev) => markConversationReadInMap(prev, conversationId, sentAt));
    } catch (err) {
      const nowIso = new Date().toISOString();
      const kind = file?.type.split('/')[0] || '';
      const failed: MessageItem = {
        id: localId,
        conversationId,
        content,
        contentType: file ? (['image', 'audio', 'video'].includes(kind) ? kind : 'document') : 'text',
        direction: 'outgoing',
        createdAt: nowIso,
        timeLabel: formatArabicTime(nowIso),
        fullDateLabel: formatArabicDateTime(nowIso),
        status: 'failed',
        senderName: user?.name || null,
        error: apiErrorMessage(err, 'تعذر الاتصال بالخادم'),
        mediaState: file ? 'ready' : null,
        mediaName: file?.name || null,
        file,
        clientId,
      };
      setMessagesMap((prev) => ({
        ...prev,
        [conversationId]: withMessage((prev[conversationId] || []).filter(({ id }) => id !== localId), failed),
      }));
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (typeof overrideText === 'string' ? overrideText : draft).trim();
    if (!activeConversation || !text || sending) return;
    setAiSuggestions((prev) => {
      if (!prev[activeConversation.id]) return prev;
      const next = { ...prev };
      delete next[activeConversation.id];
      return next;
    });
    setDraft('');
    await deliver(activeConversation.id, text);
  };

  /** What was typed goes with the file. WhatsApp shows no text with a recording. */
  const handleSendFile = async (file: File) => {
    if (!activeConversation || sending) return;
    const caption = file.type.startsWith('audio/') ? '' : draft.trim();
    if (caption) setDraft('');
    await deliver(activeConversation.id, caption, file);
  };

  const handleRetryMessage = async (failed: MessageItem) => {
    if (sending) return;
    const { conversationId, content, contentType, clientId, mediaName } = failed;
    if (clientId || contentType === 'text') {
      await deliver(conversationId, content, failed.file, clientId);
      return;
    }
    try {
      const blob = await getMessageFile(failed.id);
      await deliver(conversationId, content, new File([blob], mediaName || 'file', { type: blob.type }));
    } catch {
      showToast('تعذّر إعادة إرسال الملف');
    }
  };

  const handleStartNewChat = async () => {
    if (!newPhone.trim() || !newMessage.trim()) {
      setNewChatError('رقم الهاتف ونص الرسالة مطلوبان.');
      return;
    }
    if (startableAccounts.length > 1 && !startAccountId) {
      setNewChatError('يرجى اختيار رقم الإرسال.');
      return;
    }
    setCreatingChat(true);
    setNewChatError(null);
    try {
      const { conversation, message } = await startConversation({
        phone_number: newPhone.trim(),
        contact_name: newName.trim() || undefined,
        content: newMessage.trim(),
        whatsapp_account_id: startAccountId || undefined,
      });
      setConversations((prev) => [
        conversation,
        ...prev.filter((c) => c.id !== conversation.id),
      ]);
      setMessagesMap((prev) => ({
        ...prev,
        [conversation.id]: withMessage(prev[conversation.id], message),
      }));
      setActiveId(conversation.id);
      setMobileShowThread(true);
      setNewChatOpen(false);
      setNewPhone('');
      setNewName('');
      setNewMessage('');
      setNewAccountId('');
    } catch (err) {
      setNewChatError(apiErrorMessage(err, 'تعذر بدء المحادثة، تحقق من رقم الهاتف وحاول مجدداً.'));
    } finally {
      setCreatingChat(false);
    }
  };

  return (
    <div className="stripe-stack inbox-page-stack">
      {toastMsg && (
        <div className="order-floating-toast" role="status" aria-live="polite">
          <span>{toastMsg}</span>
        </div>
      )}

      <h1 className="sr-only">رسائل العملاء</h1>

      {error && (
        <div className="inbox-page-alert">
          <Alert tone="critical">{error}</Alert>
        </div>
      )}

      <div className={`inbox-shell ${mobileShowThread && activeConversation ? 'is-thread-open' : ''}`}>
        {/* Conversations List Column */}
        <aside className="inbox-list-col" aria-label="قائمة رسائل العملاء">
          <div className="inbox-list-controls">
            <div className="inbox-list-top-row">
              <SearchField
                value={search}
                onChange={setSearch}
                placeholder="بحث بالاسم أو الهاتف..."
                ariaLabel="بحث في رسائل العملاء"
                className="inbox-search-field"
              />
              <IconTooltipWrap label="محادثة جديدة" placement="bottom" align="end">
                <Button
                  variant="primary"
                  className="inbox-icon-btn"
                  onClick={() => setNewChatOpen(true)}
                  aria-label="محادثة جديدة"
                >
                  <MessageSquarePlus size={20} strokeWidth={1.85} />
                </Button>
              </IconTooltipWrap>
            </div>
            <div className="inbox-filters-row">
              {accountOptions.length > 1 && (
                <div className="inbox-account-filter">
                  <Select
                    ariaLabel="تصفية المحادثات حسب رقم واتساب"
                    value={accountFilter}
                    onChange={setAccountFilter}
                    options={[{ value: 'all', label: 'كل الأرقام' }, ...accountOptions]}
                  />
                </div>
              )}
              {labelChoices.length > 0 && (
                <div className="inbox-account-filter">
                  <Select
                    ariaLabel="تصفية المحادثات حسب قوائم واتساب"
                    value={chosenLabel}
                    onChange={setLabelFilter}
                    options={[{ value: 'all', label: 'كل القوائم' }, ...labelChoices]}
                  />
                </div>
              )}
              <div className="inbox-account-filter">
                <Select
                  ariaLabel="تصفية المحادثات حسب المسؤول"
                  value={chosenAssignee}
                  onChange={setAssigneeFilter}
                  options={assigneeOptions}
                />
              </div>
              <button
                type="button"
                aria-pressed={waitingOnly}
                className={`inbox-unread-chip tabular-nums ${waitingOnly ? 'is-active' : ''}`}
                title="محادثات لم يُرد على آخر رسائل العميل فيها، الأقدم انتظاراً أولاً"
                onClick={() => setWaitingOnly((prev) => !prev)}
              >
                بانتظار الرد{waiting.length > 0 && ` (${waiting.length})`}
              </button>
              <button
                type="button"
                aria-pressed={unreadOnly}
                className={`inbox-unread-chip ${unreadOnly ? 'is-active' : ''}`}
                onClick={() => setUnreadOnly((prev) => !prev)}
              >
                غير المقروءة
              </button>
            </div>
          </div>

          <div className="inbox-conv-scroll">
            {loadingList && conversations.length === 0 ? (
              <div className="empty-box">جاري تحميل المحادثات...</div>
            ) : filteredConversations.length === 0 ? (
              <div className="empty-box">
                {waitingOnly && waiting.length === 0 ? 'لا توجد محادثات بانتظار الرد' : 'لا توجد محادثات مطابقة'}
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isActive = conv.id === activeId;
                const unreadCount = unreadByConv[conv.id] || 0;
                const isUnread = unreadCount > 0;
                const hasName = isNamedInboxContact(conv);
                const formattedPhone = formatPhoneNumber(conv.phone || conv.contactName);
                // The time shown is the one that the list is sorted by.
                const waitingSince = waitingOnly ? conv.waitingSince : null;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    className={`inbox-conv-item ${isActive ? 'active' : ''} ${
                      isUnread ? 'is-unread' : ''
                    }`}
                    onClick={() => handleSelectConversation(conv)}
                  >
                    <AvatarWithChannel
                      name={hasName ? conv.contactName : ''}
                      size="md"
                    />
                    <div className="inbox-conv-body">
                      <div className="inbox-conv-top">
                        {hasName ? (
                          <span className="inbox-conv-name" dir="auto">
                            {conv.contactName}
                          </span>
                        ) : (
                          <span
                            className="inbox-conv-name orders-ltr-isolate tabular-nums"
                            dir="ltr"
                          >
                            {formattedPhone}
                          </span>
                        )}
                        <span
                          className="inbox-conv-time tabular-nums"
                          title={
                            waitingSince
                              ? `بانتظار الرد منذ ${formatArabicDateTime(waitingSince)}`
                              : conv.lastMessageAt
                                ? formatArabicDateTime(conv.lastMessageAt)
                                : undefined
                          }
                        >
                          {waitingSince ? formatInboxRelativeTime(waitingSince) : conv.timeLabel}
                        </span>
                      </div>
                      <div className="inbox-conv-sub">
                        {conv.lastMessage ? (
                          <span className="inbox-conv-preview">
                            {conv.lastMessageDirection === 'outgoing' && (
                              <span className="inbox-conv-preview-prefix">أنت: </span>
                            )}
                            <span dir="auto">{conv.lastMessage}</span>
                          </span>
                        ) : (
                          <span
                            className="inbox-conv-preview orders-ltr-isolate tabular-nums"
                            dir="ltr"
                          >
                            {formattedPhone}
                          </span>
                        )}
                        <LabelDots labels={labelsOf.get(conv.id)} />
                        <DomainChip domainId={conv.domainId} />
                        {conv.assigneeId && (
                          <span className="inbox-assignee-chip" dir="auto" title={`المسؤول: ${conv.assigneeName || 'موظف آخر'}`}>
                            {conv.assigneeId === user?.id ? 'أنت' : conv.assigneeName || 'موظف آخر'}
                          </span>
                        )}
                        {isUnread && (
                          <span
                            className="inbox-unread-badge tabular-nums"
                            aria-label={`${unreadCount} غير مقروءة`}
                          >
                            {unreadCount > 99 ? '99+' : unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Thread Column */}
        <section className="inbox-thread-col" aria-label="محتوى المحادثة">
          {!activeConversation ? (
            <div className="inbox-empty-thread">
              <MessageSquare size={28} style={{ opacity: 0.4 }} />
              <div style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                اختر محادثة لعرض الرسائل
              </div>
              <div style={{ fontSize: 13, color: 'var(--stripe-ink-muted)' }}>
                أو ابدأ محادثة جديدة من الزر الجانبي.
              </div>
            </div>
          ) : (
            <>
              <header className="inbox-thread-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <button
                    type="button"
                    className="inbox-mobile-back"
                    aria-label="العودة للمحادثات"
                    title="العودة للمحادثات"
                    onClick={() => {
                      // Left open behind the list, it would mark new messages as read.
                      setActiveId(null);
                      setMobileShowThread(false);
                    }}
                  >
                    <ArrowRight size={20} strokeWidth={1.85} />
                  </button>
                  {(() => {
                    const activeHasName = isNamedInboxContact(activeConversation);
                    const formattedPhone = formatPhoneNumber(
                      activeConversation.phone || activeConversation.contactName,
                    );
                    return (
                      <>
                        <AvatarWithChannel
                          name={activeHasName ? activeConversation.contactName : ''}
                          size="sm"
                        />
                        <div className="inbox-thread-who">
                          {activeHasName ? (
                            <>
                              <div className="inbox-thread-name" dir="auto">
                                {activeConversation.contactName}
                              </div>
                              {(activeConversation.phone || activeConversation.country) && (
                                <div className="inbox-thread-phone">
                                  {activeConversation.phone && (
                                    <span
                                      className="orders-ltr-isolate tabular-nums"
                                      dir="ltr"
                                    >
                                      {formattedPhone}
                                    </span>
                                  )}
                                  {activeConversation.phone && activeConversation.country && (
                                    <span aria-hidden="true"> · </span>
                                  )}
                                  {activeConversation.country && (
                                    <span className="orders-bidi-isolate" dir="auto">
                                      {countryName(activeConversation.country)}
                                    </span>
                                  )}
                                </div>
                              )}
                            </>
                          ) : (
                            <>
                              <div className="inbox-thread-name">
                                <span
                                  className="orders-ltr-isolate tabular-nums"
                                  dir="ltr"
                                >
                                  {formattedPhone}
                                </span>
                              </div>
                              {activeConversation.country && (
                                <div className="inbox-thread-phone" dir="auto">
                                  {countryName(activeConversation.country)}
                                </div>
                              )}
                            </>
                          )}
                          {accountOptions.length > 1 && replyAccountName && (
                            <div className="inbox-thread-phone">الرد من: <bdi>{replyAccountName}</bdi></div>
                          )}
                          <button
                            type="button"
                            className="inbox-assignee-btn"
                            title="تغيير مسؤول المحادثة"
                            onClick={() => setAssigneeFor(activeConversation)}
                          >
                            المسؤول: <bdi>{activeConversation.assigneeId ? activeConversation.assigneeName || 'موظف آخر' : 'غير محدد'}</bdi>
                          </button>
                          <LabelDots labels={labelsOf.get(activeConversation.id)} showNames />
                        </div>
                      </>
                    );
                  })()}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {(!isOnline || connectionError) && (
                    <span
                      className={`inbox-conn-error ${!isOnline ? 'is-offline' : 'is-warning'}`}
                      role="status"
                    >
                      <AlertCircle size={13} />
                      <span>غير متصل</span>
                    </span>
                  )}

                  {activeConversation.phone && (
                    <>
                      <IconTooltipWrap label="التحقق من توقيت العميل" placement="bottom" align="end">
                        <button
                          type="button"
                          onClick={() =>
                            geoLookup.open({
                              query: activeConversation.phone,
                              customerName: activeConversation.contactName,
                            })
                          }
                          className="stripe-btn stripe-btn-ghost inbox-icon-btn"
                          aria-label="التحقق من توقيت العميل"
                        >
                          <Clock size={19} strokeWidth={1.85} />
                        </button>
                      </IconTooltipWrap>
                    </>
                  )}

                  <IconTooltipWrap label="المزيد" placement="bottom" align="end">
                    <ActionMenu
                      iconOnly
                      icon={<MoreHorizontal size={20} strokeWidth={1.85} />}
                      triggerClassName="inbox-icon-btn"
                      suppressNativeTitle
                      ariaLabel="المزيد من الخيارات"
                      items={[
                        ...(activeConversation.leadId
                          ? [
                              {
                                id: 'open-lead',
                                label: 'فتح العميل المحتمل',
                                icon: <UserRound size={14} />,
                                onSelect: () => navigate(`/leads?leadId=${activeConversation.leadId}`),
                              },
                            ]
                          : []),
                        ...(activeConversation.customerId
                          ? [
                              {
                                id: 'emails',
                                label: 'بريد العميل',
                                icon: <Mail size={14} />,
                                onSelect: () => setEmailsFor(activeConversation),
                              },
                            ]
                          : []),
                        ...(!activeConversation.hasOpenLead
                          ? [
                              {
                                id: 'new-lead',
                                label: 'إنشاء عميل محتمل',
                                icon: <UserPlus size={14} />,
                                onSelect: () => setLeadFor(activeConversation),
                              },
                            ]
                          : []),
                        ...(activeConversation.phone
                          ? [
                              {
                                id: 'copy-phone',
                                label: 'نسخ رقم الهاتف',
                                icon: <Copy size={14} />,
                                onSelect: () => {
                                  const text = formatPhoneNumber(activeConversation.phone);
                                  navigator.clipboard
                                    ?.writeText(text)
                                    .then(() => showToast('تم نسخ رقم الهاتف'))
                                    .catch(() => {});
                                },
                              },
                              {
                                id: 'open-whatsapp',
                                label: 'فتح في واتساب',
                                icon: <ExternalLink size={14} />,
                                onSelect: () => {
                                  const url = whatsAppUrl(activeConversation.phone);
                                  if (url) window.open(url, '_blank', 'noopener,noreferrer');
                                },
                              },
                            ]
                          : []),
                        {
                          id: 'new-chat',
                          label: 'بدء محادثة جديدة',
                          icon: <Plus size={14} />,
                          onSelect: () => setNewChatOpen(true),
                        },
                      ]}
                    />
                  </IconTooltipWrap>
                </div>
              </header>

              <div className="inbox-messages-stage">
                <div
                  ref={messagesScrollRef}
                  className={`inbox-messages-scroll ${isMessagesScrolling ? 'is-scrolling' : ''}`}
                  onScroll={handleMessagesScroll}
                >
                  {loadingMessages && activeMessages.length === 0 ? (
                    <div className="empty-box">جاري تحميل الرسائل...</div>
                  ) : activeMessages.length === 0 ? (
                    <div className="empty-box">لا توجد رسائل بعد في هذه المحادثة</div>
                  ) : (
                    activeMessages.map((msg, idx) => {
                      const currDayKey = getLocalDateKey(msg.createdAt);
                      const prevDayKey =
                        idx > 0 ? getLocalDateKey(activeMessages[idx - 1].createdAt) : '';
                      const showDateSeparator = Boolean(currDayKey && currDayKey !== prevDayKey);
                      const dayLabel = showDateSeparator
                        ? formatChatDateSeparator(msg.createdAt)
                        : '';
                      const groupedWithPrev = isSameSenderAsPrevious(
                        activeMessages,
                        idx,
                        getLocalDateKey,
                      );
                      const spacingClass =
                        idx === 0 || showDateSeparator
                          ? ''
                          : groupedWithPrev
                            ? 'is-grouped-prev'
                            : 'is-new-group';
                      const timeOnly = formatArabicTime(msg.createdAt) || msg.timeLabel;
                      const fullDateTooltip =
                        formatArabicDateTime(msg.createdAt) ||
                        msg.fullDateLabel ||
                        msg.timeLabel;
                      return (
                        <div key={msg.id} className="inbox-msg-entry">
                          {showDateSeparator && dayLabel && (
                            <div className="inbox-date-separator" role="separator">
                              <span>{dayLabel}</span>
                            </div>
                          )}
                          <div
                            className={`inbox-msg-row ${
                              msg.direction === 'outgoing' ? 'is-outgoing' : 'is-incoming'
                            } ${spacingClass}`}
                          >
                            <div className="inbox-msg-bubble">
                              {msg.contentType !== 'text' && <MessageMedia message={msg} onResize={stayAtBottom} />}
                              {msg.content && (
                                <p className="inbox-msg-text" dir="auto">
                                  {msg.content}
                                </p>
                              )}
                              <span
                                className="inbox-msg-meta tabular-nums"
                                dir="rtl"
                                title={fullDateTooltip}
                              >
                                {msg.direction === 'outgoing' && (
                                  <span
                                    className="inbox-msg-sender"
                                    dir="auto"
                                    title={msg.senderName ? `أرسلها: ${msg.senderName}` : 'أُرسلت من الهاتف أو قبل تسجيل أسماء الموظفين'}
                                  >
                                    {msg.senderName || 'غير محدد'}
                                  </span>
                                )}
                                <span>{timeOnly}</span>
                                {msg.direction === 'outgoing' && msg.status && (
                                  msg.status === 'failed' ? (
                                    <span className="inbox-msg-failed">
                                      <AlertCircle size={11} aria-hidden="true" />
                                      <span>{msg.error ? `لم تُرسل: ${msg.error}` : 'لم تُرسل'}</span>
                                      <button
                                        type="button"
                                        className="inbox-msg-retry-btn"
                                        onClick={() => handleRetryMessage(msg)}
                                        disabled={sending}
                                      >
                                        إعادة المحاولة
                                      </button>
                                    </span>
                                  ) : msg.status === 'read' ? (
                                    <span
                                      className="inbox-msg-status is-read"
                                      aria-label="تمت القراءة"
                                      title="تمت القراءة"
                                    >
                                      <CheckCheck size={12} />
                                    </span>
                                  ) : msg.status === 'delivered' ? (
                                    <span
                                      className="inbox-msg-status is-delivered"
                                      aria-label="تم التسليم"
                                      title="تم التسليم"
                                    >
                                      <CheckCheck size={12} />
                                    </span>
                                  ) : msg.status === 'pending' ? (
                                    <span
                                      className="inbox-msg-status is-sent"
                                      aria-label="في انتظار الإرسال"
                                      title="في انتظار الإرسال"
                                    >
                                      <Clock size={11} />
                                    </span>
                                  ) : msg.status === 'sent' ? (
                                    <span
                                      className="inbox-msg-status is-sent"
                                      aria-label="تم الإرسال"
                                      title="تم الإرسال"
                                    >
                                      <Check size={12} />
                                    </span>
                                  ) : null
                                )}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {hasNewWhileScrolledUp && (
                  <button
                    type="button"
                    className="inbox-scroll-bottom-btn"
                    onClick={scrollToLatestMessage}
                  >
                    رسائل جديدة ↓
                  </button>
                )}
              </div>

              {activeConversation && aiSuggestions[activeConversation.id] ? (
                <AiSuggestionBar
                  suggestionText={aiSuggestions[activeConversation.id]}
                  onInsertAndSend={() => {
                    const txt = aiSuggestions[activeConversation.id];
                    if (txt) void handleSend(txt);
                  }}
                  onEdit={() => {
                    const txt = aiSuggestions[activeConversation.id];
                    if (txt) {
                      setDraft(txt);
                      setAiSuggestions((prev) => {
                        const next = { ...prev };
                        delete next[activeConversation.id];
                        return next;
                      });
                      composerRef.current?.focus();
                    }
                  }}
                  onDismiss={() => {
                    setAiSuggestions((prev) => {
                      const next = { ...prev };
                      delete next[activeConversation.id];
                      return next;
                    });
                  }}
                />
              ) : null}

              {replyAccount && !isLinked(replyAccount) && (
                <div className="inbox-unlinked-note" role="status">
                  <AlertCircle size={14} /> رقم «{replyAccount.name}» متوقف أو غير مرتبط بهاتف، ولا يمكن الرد منه الآن.
                </div>
              )}

              <footer className="inbox-composer">
                <ComposerFiles
                  key={activeConversation.id}
                  disabled={sending}
                  onFile={(file) => void handleSendFile(file)}
                  onProblem={showToast}
                />
                {explainedServices.length > 0 && (
                  <IconTooltipWrap label="شرح خدمة" placement="top">
                    <Button
                      variant="ghost"
                      className="inbox-icon-btn"
                      aria-label="إدراج شرح خدمة"
                      onClick={() => setExplainingFor(activeConversation.id)}
                    >
                      <Info size={20} strokeWidth={1.85} />
                    </Button>
                  </IconTooltipWrap>
                )}
                <div className="inbox-composer-input-col">
                  <TextArea
                    ref={composerRef}
                    rows={1}
                    className="inbox-composer-field"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={
                      activeConversation && aiSuggestions[activeConversation.id]
                        ? 'اكتب رسالة... (اضغط Tab لإدراج الرد الذكي)'
                        : 'اكتب رسالة...'
                    }
                    aria-label="كتابة رسالة"
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Tab' &&
                        !draft.trim() &&
                        activeConversation &&
                        aiSuggestions[activeConversation.id]
                      ) {
                        e.preventDefault();
                        setDraft(aiSuggestions[activeConversation.id]);
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                  />
                </div>
                <IconTooltipWrap
                  label={
                    <>
                      إرسال (
                      <span className="orders-ltr-isolate" dir="ltr">
                        Enter
                      </span>
                      )
                    </>
                  }
                  placement="top"
                  align="end"
                >
                  <Button
                    variant="primary"
                    className="inbox-icon-btn inbox-send-btn"
                    onClick={() => void handleSend()}
                    disabled={!draft.trim()}
                    loading={sending}
                    aria-label="إرسال"
                  >
                    <Send size={20} strokeWidth={1.85} className="inbox-send-icon-rtl" />
                  </Button>
                </IconTooltipWrap>
              </footer>
            </>
          )}
        </section>
      </div>

      {emailsFor?.customerId && (
        <CustomerEmailsModal
          customerId={emailsFor.customerId}
          customerName={emailsFor.contactName}
          onClose={() => setEmailsFor(null)}
        />
      )}

      {assigneeFor && (
        <AssigneeModal
          key={assigneeFor.id}
          conversation={assigneeFor}
          onClose={() => setAssigneeFor(null)}
          onSaved={(assignee) => {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === assigneeFor.id ? { ...c, assigneeId: assignee?.id ?? null, assigneeName: assignee?.name ?? '' } : c,
              ),
            );
            setAssigneeFor(null);
            showToast(assignee ? `مسؤول المحادثة الآن: ${assignee.name}` : 'أصبحت المحادثة بدون مسؤول');
          }}
        />
      )}

      {explainingFor && explainingFor === activeConversation?.id && (
        <ServiceMessageModal
          services={explainedServices}
          onClose={() => setExplainingFor(null)}
          onInsert={(text) => {
            setDraft((typed) => (typed.trim() ? `${typed.trimEnd()}\n\n${text}` : text));
            setExplainingFor(null);
            composerRef.current?.focus();
          }}
        />
      )}

      <LeadFromConversationModal
        conversation={leadFor}
        onClose={() => setLeadFor(null)}
        onCreated={({ id, message }) => {
          const conversationId = leadFor?.id;
          setConversations((prev) =>
            prev.map((c) => (c.id === conversationId ? { ...c, leadId: id, hasOpenLead: true } : c)),
          );
          setLeadFor(null);
          showToast(message);
          void loadConversations(true, true);
        }}
      />

      {/* Start New Chat Modal */}
      <Modal
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        title="بدء محادثة جديدة"
        subtitle="أرسل رسالة واتساب مباشرة إلى عميل جديد أو حالي"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNewChatOpen(false)}>
              إلغاء
            </Button>
            <Button variant="primary" loading={creatingChat} onClick={handleStartNewChat}>
              إرسال وبدء المحادثة
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {newChatError && <Alert tone="critical">{newChatError}</Alert>}
          {startableAccounts.length === 0 && (
            <Alert tone="warning">لا يوجد رقم واتساب مرتبط ومتاح لك لبدء المحادثة منه.</Alert>
          )}
          {startableAccounts.length > 1 && (
            <Select
              label="رقم الإرسال *"
              value={startAccountId}
              onChange={setNewAccountId}
              placeholder="اختر الرقم..."
              options={startableAccounts.map((a) => ({
                value: a.id,
                label: [a.name, a.phone_number, hasSeveralDomains && domainNameOf(a.domain_id)]
                  .filter(Boolean)
                  .join(' — '),
              }))}
            />
          )}
          <TextField
            label="رقم الهاتف (مع رمز الدولة)"
            placeholder={`+${findCountry(company().country)?.dial ?? ''} ...`}
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
            dir="ltr"
          />
          <TextField
            label="اسم العميل (اختياري)"
            placeholder="أحمد محمد"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <TextArea
            label="نص الرسالة"
            rows={3}
            placeholder="مرحباً، كيف يمكننا مساعدتك اليوم؟"
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
}
