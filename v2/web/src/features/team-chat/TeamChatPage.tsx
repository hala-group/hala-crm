import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCheck,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  Paperclip,
  Pause,
  Play,
  ReceiptText,
  Send,
  UploadCloud,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { getLeads, type LeadItem } from '../../core/api/leads.api';
import { getOrders, type OrderItem } from '../../core/api/orders.api';
import {
  createTeamGroup,
  getTeamAttachment,
  getTeamConversations,
  getTeamMembers,
  getTeamMessages,
  markTeamConversationRead,
  openDirectTeamConversation,
  saveTeamAttachmentToFiles,
  sendTeamMessage,
  uploadTeamAttachment,
  type TeamConversationItem,
  type TeamMember,
  type TeamMessageItem,
  type TeamMessageType,
} from '../../core/api/team-chat.api';
import { TeamChatSocketClient } from '../../core/services/team-chat-socket.service';
import {
  formatArabicDateTime,
  formatArabicTime,
  formatChatDateSeparator,
  formatInboxRelativeTime,
  formatLastSeenArabic,
  formatMoney,
  getLocalDateKey,
  matchesPhone,
  normalizeSearchText,
} from '../../core/utils/format';
import {
  broadcastTeamChatUnreadCount,
  computeTotalTeamUnread,
  detectComposerTrigger,
  encodeTeamShareToken,
  filterTeamConversations,
  formatRecordingDuration,
  formatTeamFileSize,
  formatTeamMessagePreview,
  getTeamAttachmentKind,
  getTeamRoleLabel,
  isAttachmentPreviewText,
  isSameTeamSenderAsPrevious,
  parseTeamMessageContent,
  playTeamChatChime,
  sortTeamConversations,
  VoiceNoteRecorder,
  type ComposerTriggerMatch,
  type SharedCrmItem,
  type TeamConversationScope,
} from '../../core/utils/team-chat';
import { Alert, Avatar, Button, SearchField, TextArea } from '../../ui';
import { ImagePreviewModal, NewTeamChatModal } from './components/TeamChatModals';
import { TeamMessageImage } from './components/TeamMessageImage';

function IconTooltipWrap({
  label,
  placement = 'bottom',
  align = 'end',
  children,
}: {
  label: ReactNode;
  placement?: 'top' | 'bottom';
  align?: 'start' | 'end' | 'center';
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

function renderAttachmentIcon(mime?: string, name?: string) {
  const kind = getTeamAttachmentKind(mime, name);
  if (kind === 'excel') return <FileSpreadsheet size={18} />;
  if (kind === 'pdf' || kind === 'doc') return <FileText size={18} />;
  if (kind === 'zip') return <FileArchive size={18} />;
  return <Paperclip size={18} />;
}

function renderHighlightedMentions(text: string): ReactNode {
  const parts = text.split(/(@[^\s\n@#]+(?:\s[^\s\n@#]+)?)/g);
  return parts.map((part, idx) =>
    part.startsWith('@') ? (
      <span key={idx} className="team-mention-highlight">
        {part}
      </span>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  );
}

export function TeamChatPage() {
  const { token, user } = useAuth();
  const currentUserId = user?.id || '';

  const [conversations, setConversations] = useState<TeamConversationItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messagesMap, setMessagesMap] = useState<Record<string, TeamMessageItem[]>>({});
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);

  const [scope, setScope] = useState<TeamConversationScope>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [search, setSearch] = useState('');

  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [draft, setDraft] = useState('');
  const [pendingShares, setPendingShares] = useState<SharedCrmItem[]>([]);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [typingUsers, setTypingUsers] = useState<Record<string, boolean>>({});
  const [isMessagesScrolling, setIsMessagesScrolling] = useState(false);
  const [hasNewWhileScrolledUp, setHasNewWhileScrolledUp] = useState(false);

  // Team directory popover & new chat modal
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [newChatModalOpen, setNewChatModalOpen] = useState(false);
  const [newChatInitialMode, setNewChatInitialMode] = useState<'direct' | 'group'>('direct');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  // @ / # CRM lookup popover state
  const [triggerMatch, setTriggerMatch] = useState<ComposerTriggerMatch | null>(null);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const [crmLoaded, setCrmLoaded] = useState(false);
  const [crmLoading, setCrmLoading] = useState(false);
  const [crmOrders, setCrmOrders] = useState<OrderItem[]>([]);
  const [crmLeads, setCrmLeads] = useState<LeadItem[]>([]);

  // Voice Note Recording
  const recorderRef = useRef<VoiceNoteRecorder | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingTimerRef = useRef<number | null>(null);

  // Audio playback
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);
  const wantedAudioRef = useRef<string | null>(null);

  // Failed attachment files stored by temp message ID for retry
  const failedFilesRef = useRef<Record<string, { file: File | Blob; filename?: string }>>({});

  // Refs for socket, directory popover, & scroll management
  const socketRef = useRef<TeamChatSocketClient | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const directoryRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);
  const prevThreadMetaRef = useRef<{
    convId: string | null;
    count: number;
    lastId: string | null;
  }>({ convId: null, count: 0, lastId: null });
  const scrollTimerRef = useRef<number | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || null,
    [conversations, activeId],
  );

  const activeMessages = activeId ? messagesMap[activeId] || [] : [];

  const totalUnreadCount = useMemo(
    () => computeTotalTeamUnread(conversations),
    [conversations],
  );

  const onlineMembersCount = useMemo(
    () => teamMembers.filter((m) => m.isOnline).length,
    [teamMembers],
  );

  useEffect(() => {
    broadcastTeamChatUnreadCount(totalUnreadCount);
  }, [totalUnreadCount]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // Close Team Directory popover on outside click or Escape
  useEffect(() => {
    if (!directoryOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (directoryRef.current?.contains(e.target as Node)) return;
      setDirectoryOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDirectoryOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [directoryOpen]);

  const { version: domainVersion } = useDomains();
  useEffect(() => setCrmLoaded(false), [domainVersion]);

  // Lazy-load Orders & Leads when "#" lookup opens
  useEffect(() => {
    if (triggerMatch?.trigger !== '#' || crmLoaded || crmLoading) return;
    setCrmLoading(true);
    Promise.all([
      getOrders().catch(() => [] as OrderItem[]),
      getLeads().catch(() => [] as LeadItem[]),
    ])
      .then(([orders, leads]) => {
        setCrmOrders(orders);
        setCrmLeads(leads);
        setCrmLoaded(true);
      })
      .finally(() => setCrmLoading(false));
  }, [triggerMatch?.trigger, crmLoaded, crmLoading]);

  const selectConversation = useCallback(async (convId: string | null) => {
    const prevId = activeIdRef.current;
    if (prevId && prevId !== convId) {
      socketRef.current?.leaveConversation(prevId);
    }

    setActiveId(convId);
    setTypingUsers({});
    setHasNewWhileScrolledUp(false);
    setTriggerMatch(null);
    isAtBottomRef.current = true;

    if (!convId) {
      setMobileShowThread(false);
      return;
    }

    setMobileShowThread(true);
    socketRef.current?.joinConversation(convId);
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
    );
    markTeamConversationRead(convId).catch(() => {});

    setLoadingMessages(true);
    try {
      const msgs = await getTeamMessages(convId);
      setMessagesMap((prev) => ({ ...prev, [convId]: msgs }));
      const latest = msgs[msgs.length - 1];
      if (latest) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  lastMessageSenderId: c.lastMessageSenderId || latest.senderId,
                  lastMessageType: c.lastMessageType || latest.type,
                  lastMessageText: c.lastMessageText || formatTeamMessagePreview(latest),
                }
              : c,
          ),
        );
      }
    } catch {
      setError('تعذر تحميل سجل الرسائل.');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  // Initial load of conversations & team members
  useEffect(() => {
    let cancelled = false;
    setLoadingConversations(true);
    setError(null);

    Promise.all([
      getTeamConversations(),
      getTeamMembers().catch(() => [] as TeamMember[]),
    ])
      .then(([convs, members]) => {
        if (cancelled) return;
        setConversations(convs);
        setTeamMembers(members);
        setLoadingConversations(false);

        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        if (!isMobile && !activeIdRef.current && convs.length > 0) {
          selectConversation(convs[0].id);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setError('تعذر تحميل دردشة الفريق، حاول مرة أخرى.');
        setLoadingConversations(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectConversation]);

  // Real-time Socket.IO subscription
  useEffect(() => {
    if (!token || !currentUserId) return;

    const client = new TeamChatSocketClient();
    socketRef.current = client;

    client.setHandlers({
      onNewMessage: (msg) => {
        const convId = msg.conversationId;
        if (convId === activeIdRef.current) {
          setMessagesMap((prev) => {
            const list = prev[convId] || [];
            if (list.some((m) => m.id === msg.id)) return prev;
            return { ...prev, [convId]: [...list, msg] };
          });
          markTeamConversationRead(convId).catch(() => {});
        }
        setConversations((prev) =>
          sortTeamConversations(
            prev.map((c) =>
              c.id === convId
                ? {
                    ...c,
                    lastMessageText: formatTeamMessagePreview(msg),
                    lastMessageAt: msg.createdAt,
                    lastMessageSenderId: msg.senderId,
                    lastMessageType: msg.type,
                  }
                : c,
            ),
          ),
        );
      },
      onIncomingMessage: ({ conversationId, message }) => {
        const isCurrent = conversationId === activeIdRef.current;
        if (!isCurrent) {
          playTeamChatChime();
        } else {
          setMessagesMap((prev) => {
            const list = prev[conversationId] || [];
            if (list.some((m) => m.id === message.id)) return prev;
            return { ...prev, [conversationId]: [...list, message] };
          });
          markTeamConversationRead(conversationId).catch(() => {});
        }
        setConversations((prev) =>
          sortTeamConversations(
            prev.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    lastMessageText: formatTeamMessagePreview(message),
                    lastMessageAt: message.createdAt,
                    lastMessageSenderId: message.senderId,
                    lastMessageType: message.type,
                    unreadCount: isCurrent ? 0 : (c.unreadCount || 0) + 1,
                  }
                : c,
            ),
          ),
        );
      },
      onConversationCreated: (conv) => {
        setConversations((prev) => {
          if (prev.some((c) => c.id === conv.id)) return prev;
          return sortTeamConversations([conv, ...prev]);
        });
      },
      onMessagesRead: ({ conversationId, readAt }) => {
        if (conversationId === activeIdRef.current) {
          setMessagesMap((prev) => ({
            ...prev,
            [conversationId]: (prev[conversationId] || []).map((m) =>
              !m.isRead ? { ...m, isRead: true, readAt } : m,
            ),
          }));
        }
      },
      onPresenceChanged: ({ userId, isOnline, lastSeenAt }) => {
        setConversations((prev) =>
          prev.map((c) =>
            c.otherUser?.id === userId
              ? { ...c, otherUser: { ...c.otherUser, isOnline, lastSeenAt } }
              : c,
          ),
        );
        setTeamMembers((prev) =>
          prev.map((m) => (m.id === userId ? { ...m, isOnline, lastSeenAt } : m)),
        );
      },
      onUserTyping: ({ conversationId, userId, isTyping }) => {
        if (conversationId === activeIdRef.current) {
          setTypingUsers((prev) => ({ ...prev, [userId]: isTyping }));
        }
      },
    });

    client.connect(token);
    if (activeIdRef.current) {
      client.joinConversation(activeIdRef.current);
    }

    return () => {
      client.disconnect();
      socketRef.current = null;
    };
  }, [token, currentUserId]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      recorderRef.current?.cancel();
      audioPlayerRef.current?.pause();
    };
  }, []);

  // Scroll to bottom when opening thread or sending; show button if scrolled up on incoming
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
      const latest = activeMessages[activeMessages.length - 1];
      if (latest?.senderId === currentUserId || isAtBottomRef.current) {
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
  }, [activeMessages, activeId, currentUserId]);

  // Auto-grow composer textarea up to 6 lines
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

  const scrollToLatestMessage = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    isAtBottomRef.current = true;
    setHasNewWhileScrolledUp(false);
  };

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
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      setIsMessagesScrolling(false);
    }, 900);
  };

  const filteredConversations = useMemo(
    () =>
      filterTeamConversations(sortTeamConversations(conversations), {
        query: search,
        scope,
        unreadOnly,
      }),
    [conversations, search, scope, unreadOnly],
  );

  const filteredDirectoryMembers = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    const sorted = [...teamMembers].sort((a, b) => Number(b.isOnline) - Number(a.isOnline));
    if (!q) return sorted;
    return sorted.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        getTeamRoleLabel(m.role).toLowerCase().includes(q),
    );
  }, [teamMembers, directoryQuery]);

  type ComposerSuggestion =
    | { kind: 'member'; member: TeamMember }
    | { kind: 'share'; item: SharedCrmItem };

  const suggestions = useMemo<ComposerSuggestion[]>(() => {
    if (!triggerMatch) return [];
    const q = normalizeSearchText(triggerMatch.query);
    if (triggerMatch.trigger === '@') {
      return teamMembers
        .filter((m) => !q || normalizeSearchText(m.name).includes(q))
        .slice(0, 6)
        .map((member) => ({ kind: 'member', member }));
    }

    const orderItems: ComposerSuggestion[] = crmOrders
      .filter(
        (o) =>
          !q ||
          normalizeSearchText(o.orderNumber).includes(q) ||
          normalizeSearchText(o.customerName).includes(q) ||
          matchesPhone(o.phone, triggerMatch.query),
      )
      .slice(0, 4)
      .map((o) => ({
        kind: 'share',
        item: {
          kind: 'order',
          id: o.id,
          title: o.orderNumber,
          subtitle: `${o.customerName} · ${formatMoney(o.totalAmount, true, o.currency)}`,
          badge: o.statusLabel,
        },
      }));

    const leadItems: ComposerSuggestion[] = crmLeads
      .filter(
        (l) =>
          !q ||
          normalizeSearchText(l.name).includes(q) ||
          matchesPhone(l.phone, triggerMatch.query) ||
          normalizeSearchText(l.location).includes(q),
      )
      .slice(0, 4)
      .map((l) => ({
        kind: 'share',
        item: {
          kind: 'lead',
          id: l.id,
          title: l.name,
          subtitle: l.location || 'عميل محتمل',
        },
      }));

    return [...orderItems, ...leadItems].slice(0, 6);
  }, [triggerMatch, teamMembers, crmOrders, crmLeads]);

  const applySuggestion = (s: ComposerSuggestion) => {
    if (!triggerMatch) return;
    const before = draft.slice(0, triggerMatch.startIndex);
    const after = draft.slice(triggerMatch.endIndex);

    if (s.kind === 'member') {
      const inserted = `@${s.member.name} `;
      const next = `${before}${inserted}${after}`;
      setDraft(next);
      setTriggerMatch(null);
      window.requestAnimationFrame(() => {
        const el = composerRef.current;
        if (el) {
          const pos = before.length + inserted.length;
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      });
      return;
    }

    const nextText = `${before}${after}`.replace(/\s{2,}/g, ' ').trimStart();
    setDraft(nextText);
    setPendingShares((prev) =>
      prev.some((p) => p.kind === s.item.kind && p.id === s.item.id)
        ? prev
        : [...prev, s.item],
    );
    setTriggerMatch(null);
    composerRef.current?.focus();
  };

  const emitTyping = (isTyping: boolean) => {
    if (!activeConversation?.otherUser) return;
    socketRef.current?.sendTyping(
      activeConversation.id,
      activeConversation.otherUser.id,
      isTyping,
    );
  };

  const sendPayload = async (
    content?: string,
    type: TeamMessageType = 'text',
    attachment?: { url: string; name: string; size?: number; mime: string },
    replaceFailedId?: string,
  ): Promise<boolean> => {
    if (!activeConversation) return false;
    setSending(true);
    try {
      const newMsg = await sendTeamMessage(activeConversation.id, {
        conversation_id: activeConversation.id,
        content: content || '',
        type,
        attachment_url: attachment?.url,
        attachment_name: attachment?.name,
        attachment_size: attachment?.size,
        attachment_mime: attachment?.mime,
      });

      setMessagesMap((prev) => {
        const list = prev[activeConversation.id] || [];
        if (replaceFailedId) {
          return {
            ...prev,
            [activeConversation.id]: list.map((m) => (m.id === replaceFailedId ? newMsg : m)),
          };
        }
        if (list.some((m) => m.id === newMsg.id)) return prev;
        return { ...prev, [activeConversation.id]: [...list, newMsg] };
      });
      setConversations((prev) =>
        sortTeamConversations(
          prev.map((c) =>
            c.id === activeConversation.id
              ? {
                  ...c,
                  lastMessageText: formatTeamMessagePreview(newMsg),
                  lastMessageAt: newMsg.createdAt,
                  lastMessageSenderId: newMsg.senderId || currentUserId,
                  lastMessageType: newMsg.type,
                }
              : c,
          ),
        ),
      );
      return true;
    } catch {
      showToast('تعذر إرسال الرسالة');
      return false;
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async () => {
    const cleanText = draft.trim();
    if ((!cleanText && pendingShares.length === 0) || sending || !activeConversation) return;
    const shareTokens = pendingShares.map(encodeTeamShareToken).join('\n');
    const payloadContent = [cleanText, shareTokens].filter(Boolean).join('\n');

    setDraft('');
    setPendingShares([]);
    setTriggerMatch(null);
    emitTyping(false);
    await sendPayload(payloadContent, 'text');
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const cursor = composerRef.current?.selectionStart ?? value.length;
    const match = detectComposerTrigger(value, cursor);
    setTriggerMatch(match);
    setActiveSuggestionIdx(0);

    emitTyping(true);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      emitTyping(false);
    }, 2000);
  };

  const handleComposerKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (triggerMatch && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSuggestionIdx((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSuggestionIdx((prev) => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applySuggestion(suggestions[activeSuggestionIdx] || suggestions[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setTriggerMatch(null);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendText();
    }
  };

  const uploadAndSendFile = async (
    file: File | Blob,
    filename?: string,
    retryMsgId?: string,
  ) => {
    if (!activeConversation) return;
    const convId = activeConversation.id;
    const displayName = file instanceof File ? file.name : filename || 'ملف مرفق';
    const inferredType: TeamMessageType =
      file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('audio/')
          ? 'audio'
          : 'file';

    setUploading(true);
    try {
      const res = await uploadTeamAttachment(file, filename);
      setUploading(false);
      const resolvedSize =
        typeof res.size === 'number' && res.size > 0
          ? res.size
          : file.size > 0
            ? file.size
            : undefined;
      const sentOk = await sendPayload(
        '',
        res.type,
        {
          url: res.url,
          name: res.name || displayName,
          size: resolvedSize,
          mime: res.mime || file.type,
        },
        retryMsgId,
      );
      if (sentOk && retryMsgId) {
        delete failedFilesRef.current[retryMsgId];
      }
    } catch {
      setUploading(false);
      const failedId = retryMsgId || `failed-${Date.now()}`;
      failedFilesRef.current[failedId] = { file, filename };
      const failedItem: TeamMessageItem = {
        id: failedId,
        conversationId: convId,
        senderId: currentUserId,
        senderName: user?.name,
        content: '',
        type: inferredType,
        attachmentName: displayName,
        attachmentSize: file.size > 0 ? file.size : undefined,
        attachmentMime: file.type,
        isRead: false,
        createdAt: new Date().toISOString(),
        uploadStatus: 'failed',
      };
      setMessagesMap((prev) => {
        const list = prev[convId] || [];
        if (list.some((m) => m.id === failedId)) return prev;
        return { ...prev, [convId]: [...list, failedItem] };
      });
    }
  };

  const handleRetryFailedUpload = async (msg: TeamMessageItem) => {
    const entry = failedFilesRef.current[msg.id];
    if (!entry) return;
    await uploadAndSendFile(entry.file, entry.filename, msg.id);
  };

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await uploadAndSendFile(file);
      e.target.value = '';
    }
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (activeConversation) setIsDraggingOver(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && activeConversation) {
      await uploadAndSendFile(file);
    }
  };

  const startRecording = async () => {
    try {
      if (!recorderRef.current) {
        recorderRef.current = new VoiceNoteRecorder();
      }
      await recorderRef.current.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      showToast('تعذر الوصول للميكروفون، يرجى منح الإذن');
    }
  };

  const stopAndSendRecording = async () => {
    if (!isRecording || !recorderRef.current) return;
    if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    try {
      const { blob } = await recorderRef.current.stop();
      await uploadAndSendFile(blob, `voice_${Date.now()}.webm`);
    } catch {
      showToast('فشل إرسال الرسالة الصوتية');
    }
  };

  const cancelRecording = () => {
    if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    recorderRef.current?.cancel();
  };

  const toggleAudioPlayback = async (messageId: string) => {
    audioPlayerRef.current?.pause();
    if (wantedAudioRef.current === messageId) {
      wantedAudioRef.current = null;
      setPlayingMessageId(null);
      return;
    }
    wantedAudioRef.current = messageId;
    setPlayingMessageId(messageId);
    let url: string | null = null;
    const finish = () => {
      if (url) URL.revokeObjectURL(url);
      if (wantedAudioRef.current !== messageId) return;
      wantedAudioRef.current = null;
      setPlayingMessageId(null);
    };
    try {
      const blob = await getTeamAttachment(messageId);
      // Another recording was chosen, or this one was stopped, while the file was loading.
      if (wantedAudioRef.current !== messageId) return;
      url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioPlayerRef.current = audio;
      audio.onended = finish;
      audio.onpause = finish;
      await audio.play();
    } catch {
      if (wantedAudioRef.current === messageId) showToast('تعذر تشغيل الرسالة الصوتية');
      finish();
    }
  };

  const handleSaveToFiles = async (messageId: string) => {
    try {
      const res = await saveTeamAttachmentToFiles(messageId);
      showToast(res.message || 'تم حفظ المرفق في مدير ملفاتك');
    } catch {
      showToast('تعذر حفظ الملف في مدير الملفات');
    }
  };

  const openNewChatModal = (mode: 'direct' | 'group') => {
    setDirectoryOpen(false);
    setNewChatInitialMode(mode);
    setNewChatModalOpen(true);
    getTeamMembers()
      .then(setTeamMembers)
      .catch(() => {});
  };

  const handleToggleDirectory = () => {
    setDirectoryOpen((prev) => {
      const next = !prev;
      if (next) {
        setDirectoryQuery('');
        getTeamMembers()
          .then(setTeamMembers)
          .catch(() => {});
      }
      return next;
    });
  };

  const handleSelectDirectMember = async (member: TeamMember) => {
    try {
      const conv = await openDirectTeamConversation(member.id);
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conv.id);
        return sortTeamConversations(exists ? prev : [conv, ...prev]);
      });
      setDirectoryOpen(false);
      setNewChatModalOpen(false);
      await selectConversation(conv.id);
    } catch {
      showToast('تعذر بدء المحادثة مع الموظف');
    }
  };

  const handleCreateGroup = async (title: string, memberIds: string[]) => {
    setCreatingGroup(true);
    try {
      const newGroup = await createTeamGroup(title, memberIds);
      setConversations((prev) => {
        if (prev.some((c) => c.id === newGroup.id)) return prev;
        return sortTeamConversations([newGroup, ...prev]);
      });
      setNewChatModalOpen(false);
      await selectConversation(newGroup.id);
    } catch {
      showToast('فشل إنشاء المجموعة');
    } finally {
      setCreatingGroup(false);
    }
  };

  const activeIsTyping = Boolean(
    activeConversation?.otherUser && typingUsers[activeConversation.otherUser.id],
  );
  const canSendNow = Boolean(draft.trim() || pendingShares.length > 0);
  const teamTooltipLabel = `الفريق (${onlineMembersCount} متصلون)`;

  return (
    <div className="stripe-stack inbox-page-stack">
      {toastMsg && (
        <div className="order-floating-toast" role="status" aria-live="polite">
          <span>{toastMsg}</span>
        </div>
      )}

      <h1 className="sr-only">دردشة الفريق</h1>

      {error && (
        <div className="inbox-page-alert">
          <Alert tone="critical">{error}</Alert>
        </div>
      )}

      <div className={`inbox-shell ${mobileShowThread ? 'is-thread-open' : ''}`}>
        {/* Conversations List Column */}
        <aside className="inbox-list-col team-list-col" aria-label="قائمة دردشة الفريق" ref={directoryRef}>
          <div className="inbox-list-controls">
            <div className="inbox-list-top-row">
              <SearchField
                value={search}
                onChange={setSearch}
                placeholder="بحث في الزملاء والمحادثات..."
                ariaLabel="بحث في دردشة الفريق"
                className="inbox-search-field"
              />
              <IconTooltipWrap label={teamTooltipLabel} placement="bottom" align="end">
                <span className="team-people-btn-wrap">
                  <Button
                    variant="secondary"
                    className="inbox-icon-btn"
                    onClick={handleToggleDirectory}
                    aria-label="الفريق"
                    aria-expanded={directoryOpen}
                  >
                    <Users size={20} strokeWidth={1.85} />
                  </Button>
                  {onlineMembersCount > 0 && (
                    <span className="team-online-count-badge tabular-nums" aria-hidden="true">
                      {onlineMembersCount > 99 ? '99+' : onlineMembersCount}
                    </span>
                  )}
                </span>
              </IconTooltipWrap>

              <IconTooltipWrap label="محادثة جديدة" placement="bottom" align="end">
                <Button
                  variant="primary"
                  className="inbox-icon-btn"
                  onClick={() => openNewChatModal('direct')}
                  aria-label="محادثة جديدة"
                >
                  <MessageSquarePlus size={20} strokeWidth={1.85} />
                </Button>
              </IconTooltipWrap>
            </div>

            <div className="inbox-filters-row">
              <div className="segmented-tabs" role="tablist" aria-label="تصفية نوع المحادثة">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'all'}
                  className={`segmented-tab ${scope === 'all' ? 'active' : ''}`}
                  onClick={() => setScope('all')}
                >
                  الكل
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'direct'}
                  className={`segmented-tab ${scope === 'direct' ? 'active' : ''}`}
                  onClick={() => setScope('direct')}
                >
                  فردية
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'groups'}
                  className={`segmented-tab ${scope === 'groups' ? 'active' : ''}`}
                  onClick={() => setScope('groups')}
                >
                  مجموعات
                </button>
              </div>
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

          {/* Team Directory Popover */}
          {directoryOpen && (
            <div className="team-directory-popover" role="dialog" aria-label="دليل الفريق">
              <div className="team-directory-head">
                <span className="team-directory-title">أعضاء الفريق</span>
                <button
                  type="button"
                  className="team-online-strip-link"
                  onClick={() => openNewChatModal('group')}
                >
                  + إنشاء مجموعة
                </button>
              </div>
              <SearchField
                value={directoryQuery}
                onChange={setDirectoryQuery}
                placeholder="ابحث عن زميل..."
                ariaLabel="بحث في دليل الفريق"
                className="team-modal-search"
              />
              <div className="team-directory-list">
                {filteredDirectoryMembers.length === 0 ? (
                  <div className="empty-box">لا يوجد أعضاء مطابقون</div>
                ) : (
                  filteredDirectoryMembers.map((member) => {
                    const lastSeen = member.isOnline
                      ? 'متصل الآن'
                      : member.lastSeenAt
                        ? formatLastSeenArabic(member.lastSeenAt)
                        : '';
                    return (
                      <button
                        key={member.id}
                        type="button"
                        className="team-member-row"
                        onClick={() => handleSelectDirectMember(member)}
                      >
                        <div className="team-member-info">
                          <span className="inbox-avatar-wrap is-sm">
                            <Avatar name={member.name} size="sm" colorful />
                            <span
                              className={`team-presence-dot is-sm ${
                                member.isOnline ? 'is-online' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </span>
                          <div className="team-member-meta">
                            <div className="team-member-name" dir="auto">
                              {member.name}
                            </div>
                            <div className="team-member-sub">
                              <span className="team-role-pill">{getTeamRoleLabel(member.role)}</span>
                              {lastSeen && (
                                <span
                                  className={`team-presence-text ${
                                    member.isOnline ? 'is-online' : ''
                                  }`}
                                >
                                  {lastSeen}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <div className="inbox-conv-scroll">
            {loadingConversations && conversations.length === 0 ? (
              <div className="empty-box">جاري تحميل المحادثات...</div>
            ) : filteredConversations.length === 0 ? (
              <div className="empty-box">
                {unreadOnly ? 'لا توجد رسائل غير مقروءة' : 'لا توجد محادثات مطابقة'}
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isActive = conv.id === activeId;
                const isUnread = (conv.unreadCount || 0) > 0;
                const isTyping = Boolean(
                  conv.otherUser?.id && typingUsers[conv.otherUser.id],
                );
                const convName = conv.isGroup
                  ? conv.title || 'مجموعة عمل'
                  : conv.otherUser?.name || 'عضو فريق';
                const relTime = conv.lastMessageAt
                  ? formatInboxRelativeTime(conv.lastMessageAt)
                  : '';
                const previewText = formatTeamMessagePreview({
                  content: conv.lastMessageText,
                  type: conv.lastMessageType,
                });
                const isSentByMe = Boolean(
                  conv.lastMessageSenderId && conv.lastMessageSenderId === currentUserId,
                );
                const showFileIcon = Boolean(
                  previewText && isAttachmentPreviewText(previewText, conv.lastMessageType),
                );

                return (
                  <button
                    key={conv.id}
                    type="button"
                    className={`inbox-conv-item ${isActive ? 'active' : ''} ${
                      isUnread ? 'is-unread' : ''
                    }`}
                    onClick={() => selectConversation(conv.id)}
                  >
                    <span className="inbox-avatar-wrap is-md">
                      {conv.isGroup ? (
                        <span className="team-group-avatar is-md" aria-hidden="true">
                          <Users size={17} strokeWidth={1.9} />
                        </span>
                      ) : (
                        <>
                          <Avatar name={convName} size="md" colorful />
                          <span
                            className={`team-presence-dot ${
                              conv.otherUser?.isOnline ? 'is-online' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </>
                      )}
                    </span>

                    <div className="inbox-conv-body">
                      <div className="inbox-conv-top">
                        <span className="team-conv-title-wrap">
                          <span className="inbox-conv-name" dir="auto">
                            {convName}
                          </span>
                          {conv.isGroup && (
                            <span className="team-group-size tabular-nums">
                              ({conv.memberIds?.length || 0})
                            </span>
                          )}
                        </span>
                        {relTime && (
                          <span
                            className="inbox-conv-time tabular-nums"
                            title={
                              conv.lastMessageAt
                                ? formatArabicDateTime(conv.lastMessageAt)
                                : undefined
                            }
                          >
                            {relTime}
                          </span>
                        )}
                      </div>

                      <div className="inbox-conv-sub">
                        <span className="inbox-conv-preview">
                          {isTyping ? (
                            <span className="team-typing-text">يكتب الآن...</span>
                          ) : (
                            <>
                              {isSentByMe && previewText && (
                                <span className="inbox-conv-preview-prefix">أنت: </span>
                              )}
                              {showFileIcon && (
                                <Paperclip
                                  size={12}
                                  className="inbox-conv-missed-icon"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="team-conv-preview-text" dir="auto">
                                {previewText || 'بدء المحادثة...'}
                              </span>
                            </>
                          )}
                        </span>
                        {isUnread && (
                          <span
                            className="inbox-unread-badge tabular-nums"
                            aria-label={`${conv.unreadCount} رسائل غير مقروءة`}
                          >
                            {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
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
        <section
          className="inbox-thread-col"
          aria-label="محتوى دردشة الفريق"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {isDraggingOver && (
            <div className="team-drop-overlay" aria-hidden="true">
              <div className="team-drop-card">
                <UploadCloud size={32} />
                <div className="team-drop-title">أفلت الملف هنا للإرسال الفوري</div>
                <div className="team-drop-sub">
                  يدعم الصور، ملفات Excel، والمستندات حتى 50MB
                </div>
              </div>
            </div>
          )}

          {!activeConversation ? (
            <div className="inbox-empty-thread">
              <MessageSquare size={28} style={{ opacity: 0.4 }} />
              <div style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                اختر محادثة لبدء المراسلة
              </div>
              <div style={{ fontSize: 13, color: 'var(--stripe-ink-muted)' }}>
                تواصل مباشرة مع زملائك في الفريق، أرسل الملفات أو سجل رسالة صوتية سريعة.
              </div>
            </div>
          ) : (
            <>
              <header className="inbox-thread-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <button
                    type="button"
                    className="inbox-mobile-back"
                    aria-label="العودة لقائمة المحادثات"
                    title="العودة لقائمة المحادثات"
                    onClick={() => selectConversation(null)}
                  >
                    <ArrowRight size={20} strokeWidth={1.85} />
                  </button>

                  <span className="inbox-avatar-wrap is-sm">
                    {activeConversation.isGroup ? (
                      <span className="team-group-avatar is-sm" aria-hidden="true">
                        <Users size={14} strokeWidth={1.9} />
                      </span>
                    ) : (
                      <>
                        <Avatar
                          name={activeConversation.otherUser?.name || 'عضو فريق'}
                          size="sm"
                          colorful
                        />
                        <span
                          className={`team-presence-dot is-sm ${
                            activeConversation.otherUser?.isOnline ? 'is-online' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </span>

                  <div style={{ minWidth: 0 }}>
                    {activeConversation.isGroup ? (
                      <>
                        <div className="team-thread-title-row">
                          <div className="inbox-thread-name" dir="auto">
                            {activeConversation.title || 'مجموعة عمل'}
                          </div>
                          <span className="team-role-pill">مجموعة عمل</span>
                        </div>
                        <div className="inbox-thread-phone tabular-nums">
                          تضم {activeConversation.memberIds?.length || 0} أعضاء من الفريق
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="team-thread-title-row">
                          <div className="inbox-thread-name" dir="auto">
                            {activeConversation.otherUser?.name || 'عضو فريق'}
                          </div>
                          <span className="team-role-pill">
                            {getTeamRoleLabel(activeConversation.otherUser?.role)}
                          </span>
                        </div>
                        {activeConversation.otherUser?.isOnline ? (
                          <div className="inbox-thread-phone">
                            <span className="team-status-online">متصل الآن</span>
                          </div>
                        ) : activeConversation.otherUser?.lastSeenAt ? (
                          <div className="inbox-thread-phone">
                            <span className="orders-bidi-isolate tabular-nums" dir="rtl">
                              {formatLastSeenArabic(activeConversation.otherUser.lastSeenAt)}
                            </span>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              </header>

              <div className="inbox-messages-stage">
                <div
                  ref={messagesScrollRef}
                  className={`inbox-messages-scroll ${isMessagesScrolling ? 'is-scrolling' : ''}`}
                  onScroll={handleMessagesScroll}
                >
                  {loadingMessages && activeMessages.length === 0 ? (
                    <div className="empty-box">جاري تحميل سجل الرسائل...</div>
                  ) : activeMessages.length === 0 ? (
                    <div className="empty-box">
                      لا توجد رسائل بعد — ابدأ المحادثة بإرسال نص أو ملف أو رسالة صوتية.
                    </div>
                  ) : (
                    activeMessages.map((msg, idx) => {
                      const isOutgoing = msg.senderId === currentUserId;
                      const currDayKey = getLocalDateKey(msg.createdAt);
                      const prevDayKey =
                        idx > 0 ? getLocalDateKey(activeMessages[idx - 1].createdAt) : '';
                      const showDateSeparator = Boolean(currDayKey && currDayKey !== prevDayKey);
                      const dayLabel = showDateSeparator
                        ? formatChatDateSeparator(msg.createdAt)
                        : '';
                      const groupedWithPrev = isSameTeamSenderAsPrevious(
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
                      const fileSizeText = formatTeamFileSize(msg.attachmentSize);
                      const isFailedUpload = msg.uploadStatus === 'failed';
                      const { text: cleanText, sharedItems } = parseTeamMessageContent(msg.content);
                      const timeOnly = formatArabicTime(msg.createdAt);
                      const fullDateTooltip = formatArabicDateTime(msg.createdAt);

                      return (
                        <div key={msg.id} className="inbox-msg-entry">
                          {showDateSeparator && dayLabel && (
                            <div className="inbox-date-separator" role="separator">
                              <span>{dayLabel}</span>
                            </div>
                          )}

                          <div
                            className={`inbox-msg-row ${
                              isOutgoing ? 'is-outgoing' : 'is-incoming'
                            } ${spacingClass}`}
                          >
                            <div
                              className={`inbox-msg-bubble team-msg-bubble ${
                                isFailedUpload ? 'is-upload-failed' : ''
                              }`}
                            >
                              {!isOutgoing &&
                                activeConversation.isGroup &&
                                !groupedWithPrev &&
                                msg.senderName && (
                                  <div className="team-msg-sender" dir="auto">
                                    {msg.senderName}
                                  </div>
                                )}

                              {cleanText && (
                                <p className="inbox-msg-text" dir="auto">
                                  {renderHighlightedMentions(cleanText)}
                                </p>
                              )}

                              {sharedItems.length > 0 && (
                                <div className="team-shared-cards">
                                  {sharedItems.map((item) => {
                                    const to =
                                      item.kind === 'order'
                                        ? `/orders/${item.id}`
                                        : `/leads?leadId=${item.id}`;
                                    return (
                                      <Link
                                        key={`${item.kind}-${item.id}`}
                                        to={to}
                                        className="team-shared-card"
                                      >
                                        <span className="team-shared-card-icon" aria-hidden="true">
                                          {item.kind === 'order' ? (
                                            <ReceiptText size={16} />
                                          ) : (
                                            <UserCheck size={16} />
                                          )}
                                        </span>
                                        <span className="team-shared-card-body">
                                          <span className="team-shared-card-top">
                                            <span className="team-shared-card-title" dir="auto">
                                              {item.kind === 'order'
                                                ? `طلب ${item.title}`
                                                : item.title}
                                            </span>
                                            {item.badge && (
                                              <span className="team-shared-card-badge">
                                                {item.badge}
                                              </span>
                                            )}
                                          </span>
                                          {item.subtitle && (
                                            <span className="team-shared-card-sub" dir="auto">
                                              {item.subtitle}
                                            </span>
                                          )}
                                        </span>
                                      </Link>
                                    );
                                  })}
                                </div>
                              )}

                              {msg.type === 'image' && msg.attachmentUrl && !isFailedUpload && (
                                <TeamMessageImage message={msg} onOpen={setPreviewImageUrl} />
                              )}

                              {(msg.type === 'file' || isFailedUpload) &&
                                (msg.attachmentUrl || isFailedUpload) && (
                                  <div
                                    className={`team-msg-file-card ${
                                      isFailedUpload ? 'is-failed' : ''
                                    }`}
                                  >
                                    <div className="team-msg-file-info">
                                      <span className="team-msg-file-icon" aria-hidden="true">
                                        {isFailedUpload ? (
                                          <AlertCircle size={18} />
                                        ) : (
                                          renderAttachmentIcon(
                                            msg.attachmentMime,
                                            msg.attachmentName,
                                          )
                                        )}
                                      </span>
                                      <div className="team-msg-file-meta">
                                        <div
                                          className="team-msg-file-name"
                                          title={msg.attachmentName}
                                          dir="auto"
                                        >
                                          {msg.attachmentName || 'ملف مرفق'}
                                        </div>
                                        {isFailedUpload ? (
                                          <div className="team-upload-error-row">
                                            <span>فشل رفع الملف</span>
                                            <button
                                              type="button"
                                              className="inbox-msg-retry-btn"
                                              onClick={() => handleRetryFailedUpload(msg)}
                                              disabled={uploading}
                                            >
                                              إعادة المحاولة
                                            </button>
                                          </div>
                                        ) : (
                                          fileSizeText && (
                                            <div
                                              className="team-msg-file-size orders-ltr-isolate tabular-nums"
                                              dir="ltr"
                                            >
                                              {fileSizeText}
                                            </div>
                                          )
                                        )}
                                      </div>
                                    </div>
                                    {!isFailedUpload && (
                                      <button
                                        type="button"
                                        className="team-file-save-btn"
                                        aria-label="حفظ في مدير ملفاتي"
                                        title="حفظ في مدير ملفاتي"
                                        onClick={() => handleSaveToFiles(msg.id)}
                                      >
                                        <FolderPlus size={16} />
                                      </button>
                                    )}
                                  </div>
                                )}

                              {msg.type === 'audio' && msg.attachmentUrl && !isFailedUpload && (
                                <div className="team-msg-audio-card">
                                  <button
                                    type="button"
                                    className="team-audio-play-btn"
                                    aria-label={
                                      playingMessageId === msg.id
                                        ? 'إيقاف الصوت'
                                        : 'تشغيل الرسالة الصوتية'
                                    }
                                    onClick={() => void toggleAudioPlayback(msg.id)}
                                  >
                                    {playingMessageId === msg.id ? (
                                      <Pause size={15} />
                                    ) : (
                                      <Play size={15} />
                                    )}
                                  </button>
                                  <div className="team-audio-wave" aria-hidden="true">
                                    <span style={{ height: 8 }} />
                                    <span style={{ height: 14 }} />
                                    <span style={{ height: 18 }} />
                                    <span style={{ height: 10 }} />
                                    <span style={{ height: 16 }} />
                                    <span style={{ height: 12 }} />
                                    <span style={{ height: 15 }} />
                                    <span style={{ height: 9 }} />
                                  </div>
                                  <span className="team-audio-label">رسالة صوتية</span>
                                </div>
                              )}

                              <span
                                className="inbox-msg-meta tabular-nums"
                                dir="rtl"
                                title={fullDateTooltip}
                              >
                                <span>{timeOnly}</span>
                                {isOutgoing && !isFailedUpload && (
                                  <span
                                    className={`inbox-msg-status ${
                                      msg.isRead ? 'is-read' : 'is-sent'
                                    }`}
                                    aria-label={msg.isRead ? 'تمت القراءة' : 'تم الإرسال'}
                                    title={msg.isRead ? 'تمت القراءة' : 'تم الإرسال'}
                                  >
                                    {msg.isRead ? <CheckCheck size={12} /> : <Check size={12} />}
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}

                  {activeIsTyping && (
                    <div className="team-typing-bubble" role="status">
                      <span>{activeConversation.otherUser?.name} يكتب الآن</span>
                      <span className="team-typing-dots" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                    </div>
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

              <div className="team-composer-wrap">
                {/* @ Mention or # CRM Share Lookup Popover */}
                {triggerMatch && (
                  <div
                    className="team-trigger-popover"
                    role="listbox"
                    aria-label={
                      triggerMatch.trigger === '@' ? 'إشارة لزميل' : 'مشاركة طلب أو عميل'
                    }
                  >
                    {triggerMatch.trigger === '#' && crmLoading ? (
                      <div className="team-trigger-empty">جاري تحميل الطلبات والعملاء...</div>
                    ) : suggestions.length === 0 ? (
                      <div className="team-trigger-empty">
                        {triggerMatch.trigger === '@'
                          ? 'لا يوجد زملاء مطابقون'
                          : 'لا توجد طلبات أو عملاء مطابقون'}
                      </div>
                    ) : (
                      suggestions.map((s, idx) => {
                        const active = idx === activeSuggestionIdx;
                        if (s.kind === 'member') {
                          return (
                            <button
                              key={s.member.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className={`team-trigger-item ${active ? 'is-active' : ''}`}
                              onClick={() => applySuggestion(s)}
                            >
                              <span className="inbox-avatar-wrap is-sm">
                                <Avatar name={s.member.name} size="sm" colorful />
                                <span
                                  className={`team-presence-dot is-sm ${
                                    s.member.isOnline ? 'is-online' : ''
                                  }`}
                                  aria-hidden="true"
                                />
                              </span>
                              <span className="team-trigger-meta">
                                <span className="team-trigger-title" dir="auto">
                                  {s.member.name}
                                </span>
                                <span className="team-role-pill">
                                  {getTeamRoleLabel(s.member.role)}
                                </span>
                              </span>
                            </button>
                          );
                        }
                        return (
                          <button
                            key={`${s.item.kind}-${s.item.id}`}
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={`team-trigger-item ${active ? 'is-active' : ''}`}
                            onClick={() => applySuggestion(s)}
                          >
                            <span className="team-shared-card-icon" aria-hidden="true">
                              {s.item.kind === 'order' ? (
                                <ReceiptText size={15} />
                              ) : (
                                <UserCheck size={15} />
                              )}
                            </span>
                            <span className="team-trigger-meta">
                              <span className="team-trigger-title" dir="auto">
                                {s.item.kind === 'order' ? `طلب ${s.item.title}` : s.item.title}
                              </span>
                              <span className="team-trigger-sub" dir="auto">
                                {s.item.subtitle}
                              </span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {pendingShares.length > 0 && (
                  <div className="team-pending-shares">
                    {pendingShares.map((item) => (
                      <span
                        key={`${item.kind}-${item.id}`}
                        className="team-pending-share-chip"
                      >
                        {item.kind === 'order' ? (
                          <ReceiptText size={13} aria-hidden="true" />
                        ) : (
                          <UserCheck size={13} aria-hidden="true" />
                        )}
                        <span dir="auto">
                          {item.kind === 'order' ? `طلب ${item.title}` : item.title}
                        </span>
                        <button
                          type="button"
                          className="team-pending-share-remove"
                          aria-label={`إزالة ${item.title}`}
                          onClick={() =>
                            setPendingShares((prev) =>
                              prev.filter((p) => !(p.kind === item.kind && p.id === item.id)),
                            )
                          }
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <footer className="inbox-composer team-composer">
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="sr-only"
                    onChange={handleFileInputChange}
                  />

                  {isRecording ? (
                    <div className="team-recording-bar">
                      <div className="team-recording-status">
                        <span className="team-recording-dot" aria-hidden="true" />
                        <span>جاري تسجيل رسالة صوتية...</span>
                        <span className="orders-ltr-isolate tabular-nums" dir="ltr">
                          {formatRecordingDuration(recordingSeconds)}
                        </span>
                      </div>
                      <div className="team-recording-actions">
                        <Button variant="ghost" size="sm" onClick={cancelRecording}>
                          إلغاء
                        </Button>
                        <Button variant="destructive" size="sm" onClick={stopAndSendRecording}>
                          إرسال التسجيل
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <IconTooltipWrap label="إرفاق ملف أو صورة" placement="top" align="start">
                        <Button
                          variant="ghost"
                          className="inbox-icon-btn"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploading}
                          aria-label="إرفاق ملف أو صورة"
                        >
                          <Paperclip size={20} strokeWidth={1.85} />
                        </Button>
                      </IconTooltipWrap>

                      <div className="inbox-composer-input-col">
                        <TextArea
                          ref={composerRef}
                          rows={1}
                          className="inbox-composer-field"
                          value={draft}
                          onChange={(e) => handleDraftChange(e.target.value)}
                          placeholder={
                            uploading
                              ? 'جاري رفع الملف...'
                              : 'اكتب رسالة... (@ لذكر زميل، # لمشاركة طلب أو عميل)'
                          }
                          aria-label="كتابة رسالة"
                          onKeyDown={handleComposerKeyDown}
                        />
                      </div>

                      {canSendNow ? (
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
                            className="inbox-icon-btn"
                            onClick={handleSendText}
                            disabled={uploading}
                            loading={sending}
                            aria-label="إرسال"
                          >
                            <Send size={20} strokeWidth={1.85} className="inbox-send-icon-rtl" />
                          </Button>
                        </IconTooltipWrap>
                      ) : (
                        <IconTooltipWrap label="تسجيل رسالة صوتية" placement="top" align="end">
                          <Button
                            variant="ghost"
                            className="inbox-icon-btn"
                            onClick={startRecording}
                            disabled={uploading}
                            aria-label="تسجيل رسالة صوتية"
                          >
                            <Mic size={20} strokeWidth={1.85} />
                          </Button>
                        </IconTooltipWrap>
                      )}
                    </>
                  )}
                </footer>
              </div>
            </>
          )}
        </section>
      </div>

      <NewTeamChatModal
        open={newChatModalOpen}
        initialMode={newChatInitialMode}
        members={teamMembers}
        submittingGroup={creatingGroup}
        onClose={() => setNewChatModalOpen(false)}
        onSelectDirectMember={handleSelectDirectMember}
        onCreateGroup={handleCreateGroup}
      />

      <ImagePreviewModal
        imageUrl={previewImageUrl}
        onClose={() => setPreviewImageUrl(null)}
      />
    </div>
  );
}
