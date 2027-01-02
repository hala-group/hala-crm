import {
  formatArabicUnit,
  formatPhoneNumber,
  formatRelativeArabic,
  normalizeDigits,
  parseUtcDate,
} from './format.ts';

export type NotificationCategory =
  | 'followup'
  | 'expiry'
  | 'messages'
  | 'tasks'
  | 'system';

export type NotificationDateGroup = 'اليوم' | 'أمس' | 'الأسبوع الماضي';

export interface NotificationItem {
  id: string;
  category: NotificationCategory;
  status: 'unread' | 'read';
  createdAt: string | null;
  timeLabel: string;
  groupDate: NotificationDateGroup;
  title: string;
  secondaryText: string;
  phoneRaw: string | null;
  phoneFormatted: string | null;
  statusBadgeText: string | null;
  clientName: string | null;
  isActionable: boolean;
  isOverdueFollowup: boolean;
  targetUrl: string;
  rawTitle: string;
  rawDescription: string;
}

export type NotificationFeedRow =
  | {
      kind: 'single';
      key: string;
      item: NotificationItem;
    }
  | {
      kind: 'cluster';
      key: string;
      category: NotificationCategory;
      summaryTitle: string;
      summaryDetail: string;
      items: NotificationItem[];
      unreadCount: number;
    };

export interface NotificationGroupSection {
  label: NotificationDateGroup;
  rows: NotificationFeedRow[];
}

export const CATEGORY_AR_LABELS: Record<NotificationCategory, string> = {
  followup: 'متابعة',
  expiry: 'تجديد',
  messages: 'محادثة',
  tasks: 'طلب',
  system: 'النظام',
};

const CATEGORY_CLUSTER_NOUNS: Record<NotificationCategory, (count: number) => string> = {
  followup: (n) => {
    if (n === 2) return 'متابعتان متأخرتان';
    if (n >= 3 && n <= 10) return `${n} متابعات متأخرة`;
    return `${n} متابعة متأخرة`;
  },
  expiry: (n) => {
    if (n === 2) return 'خدمتان قريبتا الانتهاء';
    if (n >= 3 && n <= 10) return `${n} خدمات قريبة الانتهاء`;
    return `${n} خدمة قريبة الانتهاء`;
  },
  messages: (n) => {
    if (n === 2) return 'رسالتان جديدتان';
    if (n >= 3 && n <= 10) return `${n} رسائل جديدة`;
    return `${n} رسالة جديدة`;
  },
  tasks: (n) => {
    if (n === 2) return 'طلبان للمراجعة';
    if (n >= 3 && n <= 10) return `${n} طلبات للمراجعة`;
    return `${n} طلباً للمراجعة`;
  },
  system: (n) => {
    if (n === 2) return 'تنبيهان من النظام';
    if (n >= 3 && n <= 10) return `${n} تنبيهات من النظام`;
    return `${n} تنبيهاً من النظام`;
  },
};

export function stripEmojis(input: string): string {
  return input
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0E}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNotificationCategory(rawCategory: unknown, rawTitle = ''): NotificationCategory {
  const cat = String(rawCategory || '')
    .trim()
    .toLowerCase();
  if (cat === 'followup' || cat === 'follow_up' || cat === 'reminder') return 'followup';
  if (cat === 'expiry' || cat === 'renewal' || cat === 'subscription') return 'expiry';
  if (cat === 'messages' || cat === 'message' || cat === 'inbox' || cat === 'chat') {
    return 'messages';
  }
  if (cat === 'tasks' || cat === 'task' || cat === 'order' || cat === 'orders') return 'tasks';
  if (cat === 'system' || cat === 'info') {
    // Infer actionable categories if backend fell back to system
    if (rawTitle.includes('متابعة')) return 'followup';
    if (rawTitle.includes('تجديد') || rawTitle.includes('تنتهي')) {
      return 'expiry';
    }
    if (rawTitle.includes('رسالة') || rawTitle.includes('محادثة')) return 'messages';
    if (rawTitle.includes('طلب')) return 'tasks';
    return 'system';
  }
  return 'system';
}

export function extractPhoneFromText(text: string): {
  phoneRaw: string | null;
  phoneFormatted: string | null;
  cleanedText: string;
} {
  const normalized = normalizeDigits(text);
  // Skips dates and numbers that continue a code, such as the order number ORD-20261231-578579.
  const match = normalized.match(/(?<![\w-])(?!\d{4}-\d{2}-\d{2}(?!\d))\+?\d[\d\s().-]{7,}\d/);
  if (!match) {
    return { phoneRaw: null, phoneFormatted: null, cleanedText: text };
  }
  const rawMatch = match[0].trim();
  const digits = rawMatch.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    return { phoneRaw: null, phoneFormatted: null, cleanedText: text };
  }
  const phoneRaw = digits.startsWith('1') || rawMatch.startsWith('+') ? `+${digits}` : digits;
  const phoneFormatted = formatPhoneNumber(phoneRaw);
  const cleanedText = normalized
    .replace(match[0], '')
    .replace(/\(\s*\)/g, '')
    .replace(/[·\-–—|،:]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { phoneRaw, phoneFormatted, cleanedText };
}

export function fixArabicDurationPhrasing(text: string): string {
  if (!text) return '';
  let out = normalizeDigits(text);

  out = out.replace(/(\d+)\s*(?:يوم|أيام|ايام|يوماً|يوما)/g, (_, d) =>
    formatArabicUnit('day', Number(d)),
  );
  out = out.replace(/(\d+)\s*(?:ساعة|ساعات|ساعه)/g, (_, h) =>
    formatArabicUnit('hour', Number(h)),
  );
  out = out.replace(/(\d+)\s*(?:دقيقة|دقائق|دقيقه)/g, (_, m) =>
    formatArabicUnit('minute', Number(m)),
  );

  // Clean common awkward phrases like "متأخرة منذ يومين" or "متأخرة 2 يوم"
  out = out.replace(/\bمنذ\s+(يومين|ساعتين|دقيقتين|\d+\s+(?:أيام|يوماً|ساعات|ساعة|دقائق|دقيقة))/g, 'منذ $1');
  return out;
}

function extractClientName(cleanTitle: string, cleanDesc: string): string | null {
  // Pattern: "موعد متابعة العميل SAHAR" or "متابعة مع العميل أحمد" or "خدمة أحمد تنتهي غداً"
  const titlePatterns = [
    /(?:انتهاء خدمة|عاجل: خدمة)\s+(.+?)(?:\s+تنتهي.*)?$/,
    /(?:موعد\s+)?(?:متابعة|تجديد|طلب|رسالة\s+من|محادثة\s+مع)\s+(?:العميل|عميل)?\s*[:\-]?\s*(.+)$/i,
    /العميل\s+([^\-–—(·،\n]+)/i,
  ];
  for (const re of titlePatterns) {
    const m = cleanTitle.match(re);
    if (m && m[1]) {
      const candidate = m[1]
        .replace(/^(?:مع|لـ|العميل)\s+/i, '')
        .replace(/[\-–—(·،].*$/, '')
        .trim();
      if (candidate.length >= 2 && candidate.length <= 40) {
        return candidate;
      }
    }
  }

  const descMatch = cleanDesc.match(/(?:العميل|مع|من)\s+([^\-–—(·،\n]+?)(?:\s*\(|\s+رقم|\s+متأخر|\s+ينتهي|$)/i);
  if (descMatch && descMatch[1]) {
    const candidate = descMatch[1].trim();
    if (candidate.length >= 2 && candidate.length <= 40) {
      return candidate;
    }
  }
  return null;
}

function extractStatusSummary(text: string, category: NotificationCategory): string | null {
  const fixed = fixArabicDurationPhrasing(text);

  const overdueMatch = fixed.match(
    /(?:متأخر[ةه]?|تأخير)\s*(?:منذ\s*)?(يومين|يوم|ساعتين|ساعة|دقيقتين|دقيقة|\d+\s+(?:أيام|يوماً|ساعات|ساعة|دقائق|دقيقة))/,
  );
  if (overdueMatch) {
    return `متأخرة ${overdueMatch[1]}`;
  }

  const dueSoonMatch = fixed.match(
    /(?:ينتهي|تنتهي|خلال|متبقي)\s*(يومين|يوم|ساعتين|ساعة|\d+\s+(?:أيام|يوماً|ساعات|ساعة))/,
  );
  if (dueSoonMatch) {
    return `ينتهي خلال ${dueSoonMatch[1]}`;
  }

  if (fixed.includes('مستحق') || fixed.includes('اليوم')) {
    return category === 'followup' ? 'موعد مستحق' : null;
  }
  if (fixed.includes('منتهي')) {
    return 'خدمة منتهية';
  }
  return null;
}

export function getDateGroupLabel(
  dateInput: string | null | undefined,
  now: Date = new Date(),
): NotificationDateGroup {
  const d = parseUtcDate(dateInput);
  if (!d) return 'اليوم';
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const itemMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

  if (itemMidnight >= todayStart) return 'اليوم';
  if (itemMidnight >= yesterdayStart) return 'أمس';
  return 'الأسبوع الماضي';
}

export function resolveNotificationTargetUrl(
  raw: Record<string, unknown>,
  category: NotificationCategory,
  clientName: string | null,
  phoneRaw: string | null,
): string {
  const directLink = raw.link ? String(raw.link).trim() : '';
  if (directLink && directLink.startsWith('/')) {
    return directLink;
  }

  const refType = String(raw.reference_type || '').toLowerCase();
  const refId = raw.reference_id ? String(raw.reference_id).trim() : '';

  if (refType === 'lead') {
    if (refId) return `/leads?leadId=${encodeURIComponent(refId)}`;
    const q = clientName || phoneRaw;
    return q ? `/leads?q=${encodeURIComponent(q)}` : '/leads';
  }

  if (refType === 'lead_batch') return '/leads';
  if (refType === 'task') return '/tasks';
  if (refType === 'announcement') return '/announcements';
  if (refType === 'absence') return '/settings?tab=team';
  if (refType === 'device_request') return '/settings?tab=devices';
  if (refType === 'user_device') return '/notifications';

  if (refType === 'order') {
    return refId ? `/orders/${encodeURIComponent(refId)}` : '/orders';
  }

  if (refType === 'conversation' && refId) return `/inbox?conversationId=${encodeURIComponent(refId)}`;
  if (category === 'messages') return '/inbox';
  if (category === 'expiry' || category === 'tasks') {
    if (refId) return `/orders/${encodeURIComponent(refId)}`;
    return '/orders';
  }

  const q = clientName || phoneRaw;
  return q ? `/leads?q=${encodeURIComponent(q)}` : '/leads';
}

export function mapRawNotification(
  raw: Record<string, unknown>,
  now: Date = new Date(),
): NotificationItem {
  const rawTitle = String(raw.title || 'إشعار جديد');
  const rawDescription = String(raw.message || raw.description || '');
  const category = normalizeNotificationCategory(raw.category ?? raw.type, rawTitle);
  const isRead = Boolean(raw.is_read ?? raw.status === 'read');
  const createdAt = raw.created_at ? String(raw.created_at) : null;

  const titleNoEmoji = stripEmojis(rawTitle);
  const descNoEmoji = stripEmojis(rawDescription);

  const phoneFromDesc = extractPhoneFromText(descNoEmoji);
  const phoneFromTitle = phoneFromDesc.phoneRaw ? null : extractPhoneFromText(titleNoEmoji);
  const phoneRaw = phoneFromDesc.phoneRaw || phoneFromTitle?.phoneRaw || null;
  const phoneFormatted = phoneFromDesc.phoneFormatted || phoneFromTitle?.phoneFormatted || null;

  const clientName = extractClientName(titleNoEmoji, descNoEmoji);
  const typeVerb =
    category === 'followup'
      ? 'متابعة'
      : category === 'expiry'
        ? 'تجديد'
        : category === 'messages'
          ? 'محادثة'
          : category === 'tasks'
            ? 'طلب'
            : '';

  const conciseTitle = clientName && typeVerb
    ? `${typeVerb} ${clientName}`
    : fixArabicDurationPhrasing(titleNoEmoji).replace(/^العميل\s+/, '').slice(0, 44) || 'تنبيه جديد';

  // The words of an announcement say nothing about the state of a record.
  const statusBadgeText = raw.reference_type === 'announcement' ? null : extractStatusSummary(`${titleNoEmoji} ${descNoEmoji}`, category);

  // Build concise, non-repetitive secondary text
  let secondaryText = '';
  if (statusBadgeText) {
    secondaryText = statusBadgeText;
  } else {
    let snippet = fixArabicDurationPhrasing(phoneFromDesc.cleanedText);
    if (clientName) {
      snippet = snippet.replace(new RegExp(clientName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '').trim();
    }
    snippet = snippet
      .replace(/^(?:لديك\s+موعد\s+متابعة\s+مستحق\s+مع\s+(?:العميل)?|متابعة\s+(?:العميل)?|رسالة\s+جديدة\s+من\s+(?:العميل)?)/i, '')
      .replace(/^[:\-،·\s]+|[:\-،·\s]+$/g, '')
      .trim();
    secondaryText = snippet.slice(0, 68);
  }

  const isActionable = category !== 'system' || raw.reference_type === 'absence' || raw.reference_type === 'announcement';
  const isOverdueFollowup =
    category === 'followup' &&
    Boolean(statusBadgeText?.includes('متأخرة') || titleNoEmoji.includes('متأخر') || descNoEmoji.includes('متأخر'));

  return {
    id: String(raw.id || ''),
    category,
    status: isRead ? 'read' : 'unread',
    createdAt,
    timeLabel: formatRelativeArabic(createdAt, now),
    groupDate: getDateGroupLabel(createdAt, now),
    title: conciseTitle,
    secondaryText,
    phoneRaw,
    phoneFormatted,
    statusBadgeText,
    clientName,
    isActionable,
    isOverdueFollowup,
    targetUrl: resolveNotificationTargetUrl(raw, category, clientName, phoneRaw),
    rawTitle,
    rawDescription,
  };
}

/**
 * Groups notifications by time period ('اليوم', 'أمس', 'الأسبوع الماضي') and
 * collapses consecutive/similar clusters of 3+ matching items (e.g. overdue follow-ups)
 * into a single expandable cluster row.
 */
export function groupNotifications(items: NotificationItem[]): NotificationGroupSection[] {
  const order: NotificationDateGroup[] = ['اليوم', 'أمس', 'الأسبوع الماضي'];
  const byDate = new Map<NotificationDateGroup, NotificationItem[]>();

  for (const item of items) {
    const arr = byDate.get(item.groupDate) || [];
    arr.push(item);
    byDate.set(item.groupDate, arr);
  }

  const sections: NotificationGroupSection[] = [];

  for (const label of order) {
    const list = byDate.get(label);
    if (!list || list.length === 0) continue;

    const rows: NotificationFeedRow[] = [];
    // Cluster overdue follow-ups or same-category clusters when >= 3 in same date section
    const overdueFollowups = list.filter((i) => i.isOverdueFollowup);
    const clusteredIds = new Set<string>();

    if (overdueFollowups.length >= 3) {
      overdueFollowups.forEach((i) => clusteredIds.add(i.id));
      rows.push({
        kind: 'cluster',
        key: `${label}-followup-overdue`,
        category: 'followup',
        summaryTitle: CATEGORY_CLUSTER_NOUNS.followup(overdueFollowups.length),
        summaryDetail: overdueFollowups
          .slice(0, 3)
          .map((i) => i.clientName || i.title.replace(/^متابعة\s+/, ''))
          .join('، '),
        items: overdueFollowups,
        unreadCount: overdueFollowups.filter((i) => i.status === 'unread').length,
      });
    }

    for (const item of list) {
      if (clusteredIds.has(item.id)) continue;
      rows.push({
        kind: 'single',
        key: item.id,
        item,
      });
    }

    sections.push({ label, rows });
  }

  return sections;
}
