import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';

export interface DateTimeFieldProps {
  label?: string;
  value: string; // "YYYY-MM-DDTHH:mm" or ""
  onChange: (value: string) => void;
  placeholder?: string;
  id?: string;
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

function parseValue(val: string): {
  year: number;
  month: number;
  day: number;
  hour24: number;
  minute: number;
} | null {
  if (!val) return null;
  const match = val.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]) - 1,
    day: Number(match[3]),
    hour24: Number(match[4]),
    minute: Number(match[5]),
  };
}

function formatDisplay(val: string): string {
  const p = parseValue(val);
  if (!p) return '';
  const period = p.hour24 >= 12 ? 'م' : 'ص';
  const hour12 = p.hour24 % 12 || 12;
  return `${p.year}/${pad2(p.month + 1)}/${pad2(p.day)} · ${pad2(hour12)}:${pad2(p.minute)} ${period}`;
}

export function DateTimeField({
  label,
  value,
  onChange,
  placeholder = 'اختر التاريخ والوقت...',
  id,
}: DateTimeFieldProps) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => parseValue(value), [value]);
  const now = useMemo(() => new Date(), []);

  const [open, setOpen] = useState(false);
  const [timePickerOpen, setTimePickerOpen] = useState<'hour' | 'min' | null>(null);
  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? now.getMonth());
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });

  useEffect(() => {
    if (open && parsed) {
      setViewYear(parsed.year);
      setViewMonth(parsed.month);
    }
  }, [open, parsed]);

  const updatePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 340 && rect.top > 340;
    const width = 292;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    setPos({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left,
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (open) updatePos();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open]);

  const daysGrid = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const activeHour24 = parsed?.hour24 ?? 10;
  const activeMinute = parsed?.minute ?? 0;
  const activeHour12 = activeHour24 % 12 || 12;
  const activeAmPm: 'AM' | 'PM' = activeHour24 >= 12 ? 'PM' : 'AM';

  const commit = (y: number, m: number, d: number, h24: number, min: number) => {
    onChange(`${y}-${pad2(m + 1)}-${pad2(d)}T${pad2(h24)}:${pad2(min)}`);
  };

  const handleSelectDay = (day: number) => {
    commit(viewYear, viewMonth, day, activeHour24, activeMinute);
  };

  const handleTimeChange = (hour12: number, ampm: 'AM' | 'PM', minute: number) => {
    let h24 = hour12 % 12;
    if (ampm === 'PM') h24 += 12;
    const base = parsed ?? {
      year: viewYear,
      month: viewMonth,
      day: now.getDate(),
    };
    commit(base.year, base.month, base.day, h24, minute);
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const displayStr = formatDisplay(value);

  return (
    <div className="stripe-field">
      {label && (
        <label htmlFor={controlId} className="stripe-field-label">
          {label}
        </label>
      )}

      <div className={`stripe-custom-trigger-wrap ${open ? 'is-open' : ''}`}>
        <button
          ref={triggerRef}
          id={controlId}
          type="button"
          className="stripe-custom-trigger-inner"
          onClick={() => setOpen((p) => !p)}
        >
          <Calendar size={15} style={{ color: 'var(--stripe-ink-muted)', flexShrink: 0 }} />
          <span
            className="stripe-custom-trigger-text ltr tabular-nums"
            style={{
              textAlign: 'start',
              color: displayStr ? 'var(--stripe-ink)' : 'var(--stripe-ink-placeholder)',
            }}
          >
            {displayStr || placeholder}
          </span>
        </button>

        {value && (
          <button
            type="button"
            className="stripe-clear-btn"
            aria-label="مسح الموعد"
            onClick={() => onChange('')}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {open &&
        createPortal(
          <div
            ref={popRef}
            className="stripe-dt-popover"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              transform: pos.openUp ? 'translateY(-100%)' : undefined,
            }}
          >
            {/* Month Header */}
            <div className="stripe-dt-header">
              <button
                type="button"
                className="stripe-dt-nav"
                aria-label="الشهر السابق"
                onClick={() => shiftMonth(-1)}
              >
                <ChevronRight size={15} />
              </button>
              <span className="stripe-dt-month">
                {MONTHS_AR[viewMonth]} <span className="tabular-nums">{viewYear}</span>
              </span>
              <button
                type="button"
                className="stripe-dt-nav"
                aria-label="الشهر التالي"
                onClick={() => shiftMonth(1)}
              >
                <ChevronLeft size={15} />
              </button>
            </div>

            {/* Weekdays */}
            <div className="stripe-dt-weekdays">
              {WEEKDAYS_AR.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>

            {/* Days Grid */}
            <div className="stripe-dt-days">
              {daysGrid.map((day, idx) => {
                if (day === null) return <span key={`empty-${idx}`} />;
                const isSelected =
                  parsed &&
                  parsed.year === viewYear &&
                  parsed.month === viewMonth &&
                  parsed.day === day;
                const isToday =
                  now.getFullYear() === viewYear &&
                  now.getMonth() === viewMonth &&
                  now.getDate() === day;

                return (
                  <button
                    key={day}
                    type="button"
                    className={`stripe-dt-day tabular-nums ${isSelected ? 'selected' : ''} ${
                      isToday ? 'today' : ''
                    }`}
                    onClick={() => handleSelectDay(day)}
                  >
                    {day}
                  </button>
                );
              })}
            </div>

            {/* Time Controls (100% custom) */}
            <div className="stripe-dt-time">
              <span style={{ fontSize: 12, color: 'var(--stripe-ink-muted)', fontWeight: 500 }}>
                الوقت
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative' }} dir="ltr">
                <button
                  type="button"
                  className="stripe-dt-time-select tabular-nums"
                  onClick={() => setTimePickerOpen((p) => (p === 'hour' ? null : 'hour'))}
                >
                  {pad2(activeHour12)}
                </button>
                <span>:</span>
                <button
                  type="button"
                  className="stripe-dt-time-select tabular-nums"
                  onClick={() => setTimePickerOpen((p) => (p === 'min' ? null : 'min'))}
                >
                  {pad2(activeMinute)}
                </button>

                {timePickerOpen === 'hour' && (
                  <div className="stripe-dt-sublist">
                    {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                      <button
                        key={h}
                        type="button"
                        className={`stripe-dropdown-option tabular-nums ${activeHour12 === h ? 'selected' : ''}`}
                        style={{ padding: '4px 10px', justifyContent: 'center' }}
                        onClick={() => {
                          handleTimeChange(h, activeAmPm, activeMinute);
                          setTimePickerOpen(null);
                        }}
                      >
                        {pad2(h)}
                      </button>
                    ))}
                  </div>
                )}

                {timePickerOpen === 'min' && (
                  <div className="stripe-dt-sublist" style={{ insetInlineStart: 42 }}>
                    {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`stripe-dropdown-option tabular-nums ${activeMinute === m ? 'selected' : ''}`}
                        style={{ padding: '4px 10px', justifyContent: 'center' }}
                        onClick={() => {
                          handleTimeChange(activeHour12, activeAmPm, m);
                          setTimePickerOpen(null);
                        }}
                      >
                        {pad2(m)}
                      </button>
                    ))}
                  </div>
                )}

                <div className="segmented-tabs" style={{ padding: 2 }}>
                  <button
                    type="button"
                    className={`segmented-tab ${activeAmPm === 'AM' ? 'active' : ''}`}
                    style={{ padding: '2px 7px', fontSize: 11.5 }}
                    onClick={() => handleTimeChange(activeHour12, 'AM', activeMinute)}
                  >
                    ص
                  </button>
                  <button
                    type="button"
                    className={`segmented-tab ${activeAmPm === 'PM' ? 'active' : ''}`}
                    style={{ padding: '2px 7px', fontSize: 11.5 }}
                    onClick={() => handleTimeChange(activeHour12, 'PM', activeMinute)}
                  >
                    م
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
