import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, ChevronLeft, Clock, MessageSquare, Phone, PhoneOff } from 'lucide-react';
import { getLeads, updateLead, type LeadItem } from '../../core/api/leads.api';
import { useAuth } from '../../core/context/AuthContext';
import { useCompany } from '../../core/context/CompanyContext';
import { useGeoLookup } from '../../core/context/GeoLookupContext';
import { formatMinutesArabic12, time24ToMinutes } from '../../core/utils/call-window-config';
import { getCallingStatus, resolveCustomerTimezone, type CallWindowStatus } from '../../core/utils/calling-time';
import { countryOfPhone, englishName, findCountry, internationalPhone, phoneDigits } from '../../core/utils/countries';
import { formatPhoneNumber, matchesPhone, normalizeSearchText } from '../../core/utils/format';
import { countriesFrom, flagOf } from '../../core/utils/order-wizard';
import { isAdminRole } from '../../core/utils/permissions';
import { Alert, Button, Modal, SearchField, Select } from '../../ui';

const STATUS_ICONS: Record<CallWindowStatus, typeof Phone> = {
  allowed: Phone,
  warning: Clock,
  forbidden: PhoneOff,
};

/** What time it is for a customer, by the country or the number, and whether a call suits now. */
export function CallingTimeModal() {
  const { isOpen, initialQuery, contextLeadId, contextCustomerName, callWindow, close } = useGeoLookup();
  const { user } = useAuth();
  const { country: home } = useCompany();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [leads, setLeads] = useState<LeadItem[] | null>(null);
  const [leadId, setLeadId] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'positive' | 'critical'; message: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery(initialQuery);
    setLeads(null);
    setLeadId('');
    setFeedback(null);
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, [isOpen, initialQuery]);

  const isPhone = phoneDigits(query).length >= 7;
  const country = isPhone ? countryOfPhone(internationalPhone(query, home)) : findCountry(query);
  const info = country
    ? getCallingStatus(resolveCustomerTimezone(isPhone ? query : null, country.code), now, callWindow)
    : null;

  const matching = useMemo(() => {
    const text = normalizeSearchText(query);
    const digits = phoneDigits(query);
    return countriesFrom(home).filter(
      (item) =>
        !text ||
        normalizeSearchText(item.name).includes(text) ||
        englishName(item).toLowerCase().includes(text) ||
        (digits !== '' && item.dial.startsWith(digits)),
    );
  }, [query, home]);

  const schedule = async (id: string, name?: string) => {
    if (!info || !country) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateLead(id, {
        follow_up_at: info.nextWindowStart.toISOString(),
        reminder_note: `متابعة مع بداية ساعات الاتصال (${info.windowStart} بتوقيت ${country.name})`,
      });
      setLeads(null);
      setFeedback({
        tone: 'positive',
        message: `تمت جدولة المتابعة${name ? ` لـ ${name}` : ''} الساعة ${info.windowStart} بتوقيت العميل.`,
      });
    } catch {
      setFeedback({ tone: 'critical', message: 'تعذّر جدولة المتابعة، حاول مرة أخرى.' });
    } finally {
      setBusy(false);
    }
  };

  /** Opened from a lead: that one. Otherwise the lead with this number, or one to be chosen. */
  const startScheduling = async () => {
    if (contextLeadId) return schedule(contextLeadId, contextCustomerName ?? undefined);
    setBusy(true);
    setFeedback(null);
    try {
      const list = await getLeads();
      const known = isPhone ? list.find((lead) => matchesPhone(lead.phone, query)) : undefined;
      if (known) return await schedule(known.id, known.name);
      setLeads(list);
    } catch {
      setFeedback({ tone: 'critical', message: 'تعذّر تحميل العملاء المحتملين.' });
    } finally {
      setBusy(false);
    }
  };

  const StatusIcon = info ? STATUS_ICONS[info.status] : Clock;
  const percent = (minutes: number) => `${(minutes / 1440) * 100}%`;
  const chosenLead = leads?.find(({ id }) => id === leadId);

  return (
    <Modal
      open={isOpen}
      onClose={close}
      title="توقيت العميل"
      subtitle="الوقت الآن عند العميل، وهل يناسبه الاتصال"
      footer={
        <span className="geo-call-window-info">
          <span>
            ساعات الاتصال: {formatMinutesArabic12(time24ToMinutes(callWindow.startTime))} –{' '}
            {formatMinutesArabic12(time24ToMinutes(callWindow.endTime))}
          </span>
          {isAdminRole(user?.role) && (
            <button
              type="button"
              className="geo-edit-window-link"
              onClick={() => {
                close();
                navigate('/settings?tab=company#call-window');
              }}
            >
              تعديل
            </button>
          )}
        </span>
      }
    >
      <div className="geo-result-stack">
        <SearchField value={query} onChange={setQuery} placeholder="اسم الدولة أو رقم الهاتف..." />

        {info && country ? (
          <>
            <div className={`geo-compact-banner is-${info.status}`} aria-live="polite">
              <span className="geo-compact-banner-icon" aria-hidden="true">
                <StatusIcon size={20} />
              </span>
              <div className="geo-compact-banner-text">
                <div className="geo-compact-banner-title">{info.title}</div>
                <div className="geo-compact-banner-sub">
                  الساعة {info.localTime} في {country.name} · {info.countdown}
                </div>
              </div>
            </div>

            <div className="geo-time-pair">
              <div className="geo-time-cell">
                <div className="geo-time-cell-main">
                  <span className="geo-time-cell-k">عند العميل:</span>{' '}
                  <strong className="geo-time-cell-v">{info.localTime}</strong>
                  <span className="geo-time-cell-loc">
                    {' '}
                    · {country.name} <span dir="ltr">(+{country.dial})</span>
                  </span>
                </div>
                <div className="geo-time-cell-offset">{info.offsetText}</div>
              </div>
              <div className="geo-time-cell">
                <div className="geo-time-cell-main">
                  <span className="geo-time-cell-k">عندك:</span>{' '}
                  <strong className="geo-time-cell-v">{info.companyTime}</strong>
                </div>
                <div className="geo-time-cell-offset">توقيت الشركة</div>
              </div>
            </div>

            <div className="geo-timeline-wrap">
              <div className="geo-timeline-track" aria-hidden="true">
                <div
                  className="geo-timeline-window"
                  style={{
                    right: percent(info.windowStartMinutes),
                    width: percent(Math.max(60, info.windowEndMinutes - info.windowStartMinutes)),
                  }}
                />
                <div className={`geo-timeline-now is-${info.status}`} style={{ right: percent(info.totalMinutes) }}>
                  <span className="geo-timeline-now-label">الآن</span>
                </div>
              </div>
              <div className="geo-timeline-labels">
                <span style={{ right: percent(info.windowStartMinutes) }}>{info.windowStart}</span>
                <span style={{ right: percent(info.windowEndMinutes) }}>{info.windowEnd}</span>
              </div>
            </div>

            {feedback && <Alert tone={feedback.tone}>{feedback.message}</Alert>}

            <div className="geo-actions-row">
              {!info.isCallingAllowed ? (
                <Button
                  variant="primary"
                  icon={<CalendarClock size={15} />}
                  loading={busy}
                  onClick={() => void startScheduling()}
                >
                  جدولة متابعة الساعة {info.windowStart} بتوقيت العميل
                </Button>
              ) : (
                isPhone && (
                  <Button
                    variant="primary"
                    icon={<MessageSquare size={15} />}
                    onClick={() => {
                      close();
                      navigate(`/inbox?phone=${encodeURIComponent(query)}`);
                    }}
                  >
                    مراسلة العميل
                  </Button>
                )
              )}
            </div>

            {leads && !info.isCallingAllowed && (
              <div className="geo-lead-picker">
                <Select
                  label="العميل المحتمل"
                  value={leadId}
                  onChange={setLeadId}
                  placeholder="اختر العميل..."
                  searchable
                  options={leads.map(({ id, name, phone }) => ({
                    value: id,
                    label: `${name} · ${formatPhoneNumber(phone)}`,
                  }))}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!chosenLead}
                  loading={busy}
                  onClick={() => chosenLead && void schedule(chosenLead.id, chosenLead.name)}
                >
                  حفظ المتابعة
                </Button>
              </div>
            )}

            <p className="geo-disclaimer">
              التوقيت تقديري حسب الدولة، وقد يختلف في الدول التي بها أكثر من توقيت.
            </p>
          </>
        ) : (
          <div className="geo-country-list">
            {matching.length === 0 && (
              <div className="empty-box">لا توجد دولة بهذا الاسم أو الرقم. اكتب الرقم مع رمز الدولة.</div>
            )}
            {matching.map((item) => {
              const { status, title, localTime } = getCallingStatus(
                resolveCustomerTimezone(null, item.code),
                now,
                callWindow,
              );
              return (
                <button
                  key={item.code}
                  type="button"
                  className="geo-dir-row-clean"
                  title={title}
                  onClick={() => setQuery(item.name)}
                >
                  <span aria-hidden="true">{flagOf(item)}</span>
                  <span className="geo-dir-cities-wrap">
                    <strong className="geo-dir-main-city">{item.name}</strong>
                  </span>
                  <span className="geo-dir-diff-tz">
                    <span className={`geo-tz-dot is-${status}`} role="img" aria-label={title} />
                    <strong>{localTime}</strong>
                  </span>
                  <ChevronLeft size={15} className="geo-dir-chevron" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
