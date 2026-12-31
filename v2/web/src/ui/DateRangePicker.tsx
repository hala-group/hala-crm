import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatArabicDate } from '../core/utils/format';

export type DateRangePreset = 'all' | 'today' | 'last_7' | 'last_30' | 'custom';

export interface DateRangeValue {
  preset: DateRangePreset;
  fromDate: string; // YYYY-MM-DD or ''
  toDate: string; // YYYY-MM-DD or ''
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
  ariaLabel?: string;
}

const WEEKDAYS_AR = ['أح', 'إث', 'ثل', 'أر', 'خم', 'جم', 'سب'];
const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDays(base: Date, delta: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  next.setDate(next.getDate() + delta);
  return next;
}

function computePresetDates(preset: Exclude<DateRangePreset, 'custom'>): {
  fromDate: string;
  toDate: string;
} {
  if (preset === 'all') return { fromDate: '', toDate: '' };
  const now = new Date();
  const todayStr = toYmd(now);
  if (preset === 'today') return { fromDate: todayStr, toDate: todayStr };
  if (preset === 'last_7') return { fromDate: toYmd(addDays(now, -6)), toDate: todayStr };
  return { fromDate: toYmd(addDays(now, -29)), toDate: todayStr };
}

function formatTriggerLabel(value: DateRangeValue): string {
  if (value.preset === 'all' || (!value.fromDate && !value.toDate)) {
    return 'كل التواريخ';
  }
  if (value.preset === 'today') return 'اليوم';
  if (value.preset === 'last_7') return 'آخر 7 أيام';
  if (value.preset === 'last_30') return 'آخر 30 يوماً';
  if (value.fromDate && value.toDate) {
    if (value.fromDate === value.toDate) {
      return formatArabicDate(`${value.fromDate}T12:00:00Z`);
    }
    return `${formatArabicDate(`${value.fromDate}T12:00:00Z`)} – ${formatArabicDate(`${value.toDate}T12:00:00Z`)}`;
  }
  if (value.fromDate) return `من ${formatArabicDate(`${value.fromDate}T12:00:00Z`)}`;
  return `حتى ${formatArabicDate(`${value.toDate}T12:00:00Z`)}`;
}

export function DateRangePicker({
  value,
  onChange,
  ariaLabel = 'اختيار النطاق الزمني',
}: DateRangePickerProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const now = new Date();
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [draftFrom, setDraftFrom] = useState(value.fromDate);
  const [draftTo, setDraftTo] = useState(value.toDate);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    setDraftFrom(value.fromDate);
    setDraftTo(value.toDate);
  }, [value.fromDate, value.toDate]);

  const updatePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popWidth = 310;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - popWidth - 8);
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow >= 340 ? rect.bottom + 6 : Math.max(8, rect.top - 346);
    setPos({ top, left });
  };

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const calendarDays = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const totalDays = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= totalDays; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const selectPreset = (preset: Exclude<DateRangePreset, 'custom'>) => {
    const range = computePresetDates(preset);
    onChange({ preset, fromDate: range.fromDate, toDate: range.toDate });
    setOpen(false);
  };

  const handleDayClick = (dayNum: number) => {
    const clicked = `${viewYear}-${pad2(viewMonth + 1)}-${pad2(dayNum)}`;
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(clicked);
      setDraftTo('');
      return;
    }
    if (clicked < draftFrom) {
      setDraftTo(draftFrom);
      setDraftFrom(clicked);
    } else {
      setDraftTo(clicked);
    }
  };

  const applyCustomRange = () => {
    const from = draftFrom;
    const to = draftTo || draftFrom;
    onChange({
      preset: from || to ? 'custom' : 'all',
      fromDate: from,
      toDate: to,
    });
    setOpen(false);
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const hasValue = value.preset !== 'all' && Boolean(value.fromDate || value.toDate);
  const labelText = formatTriggerLabel(value);

  return (
    <div ref={triggerRef} className="stripe-date-range-picker">
      <div className={`stripe-custom-trigger-wrap ${open ? 'is-open' : ''}`}>
        <button
          type="button"
          className="stripe-custom-trigger-inner"
          aria-label={ariaLabel}
          aria-expanded={open}
          onClick={() => setOpen((p) => !p)}
        >
          <Calendar size={14} style={{ color: 'var(--stripe-ink-muted)', flexShrink: 0 }} />
          <span
            className="stripe-custom-trigger-text"
            style={!hasValue ? { color: 'var(--stripe-ink-muted)' } : undefined}
          >
            {labelText}
          </span>
        </button>
        {hasValue && (
          <button
            type="button"
            className="stripe-clear-btn"
            aria-label="مسح النطاق الزمني"
            title="مسح النطاق الزمني"
            onClick={(e) => {
              e.stopPropagation();
              onChange({ preset: 'all', fromDate: '', toDate: '' });
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="stripe-dt-popover stripe-daterange-popover"
            style={{ position: 'fixed', top: pos.top, left: pos.left, width: 310 }}
          >
            <div className="stripe-daterange-presets">
              <button
                type="button"
                className={`stripe-daterange-preset ${value.preset === 'today' ? 'active' : ''}`}
                onClick={() => selectPreset('today')}
              >
                اليوم
              </button>
              <button
                type="button"
                className={`stripe-daterange-preset ${value.preset === 'last_7' ? 'active' : ''}`}
                onClick={() => selectPreset('last_7')}
              >
                7 أيام
              </button>
              <button
                type="button"
                className={`stripe-daterange-preset ${value.preset === 'last_30' ? 'active' : ''}`}
                onClick={() => selectPreset('last_30')}
              >
                30 يوماً
              </button>
              <button
                type="button"
                className={`stripe-daterange-preset ${value.preset === 'all' ? 'active' : ''}`}
                onClick={() => selectPreset('all')}
              >
                الكل
              </button>
            </div>

            <div className="stripe-dt-header">
              <button
                type="button"
                className="stripe-dt-nav-btn"
                onClick={prevMonth}
                aria-label="الشهر السابق"
              >
                <ChevronRight size={15} />
              </button>
              <span className="stripe-dt-month">
                {MONTHS_AR[viewMonth]} {viewYear}
              </span>
              <button
                type="button"
                className="stripe-dt-nav-btn"
                onClick={nextMonth}
                aria-label="الشهر التالي"
              >
                <ChevronLeft size={15} />
              </button>
            </div>

            <div className="stripe-dt-weekdays">
              {WEEKDAYS_AR.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>

            <div className="stripe-dt-grid">
              {calendarDays.map((dayNum, idx) => {
                if (dayNum === null) return <span key={`empty-${idx}`} />;
                const ymd = `${viewYear}-${pad2(viewMonth + 1)}-${pad2(dayNum)}`;
                const isStart = ymd === draftFrom;
                const isEnd = ymd === draftTo;
                const isInRange =
                  Boolean(draftFrom && draftTo) && ymd >= draftFrom && ymd <= draftTo;
                return (
                  <button
                    key={ymd}
                    type="button"
                    className={`stripe-dt-day ${isStart || isEnd ? 'selected' : isInRange ? 'in-range' : ''}`}
                    onClick={() => handleDayClick(dayNum)}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>

            <div className="stripe-dt-footer">
              <span className="stripe-daterange-draft-label">
                {draftFrom
                  ? draftTo && draftTo !== draftFrom
                    ? `${formatArabicDate(`${draftFrom}T12:00:00Z`)} → ${formatArabicDate(`${draftTo}T12:00:00Z`)}`
                    : formatArabicDate(`${draftFrom}T12:00:00Z`)
                  : 'اختر البداية والنهاية'}
              </span>
              <button
                type="button"
                className="stripe-btn stripe-btn-primary"
                style={{ height: 28, paddingInline: 10, fontSize: 12 }}
                onClick={applyCustomRange}
              >
                تطبيق
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
