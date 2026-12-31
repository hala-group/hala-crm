import { useRef } from 'react';
import { CheckCircle2, Circle, RefreshCw, Save, UploadCloud } from 'lucide-react';
import { tenantLogoUrl, type TenantSettings } from '../../../core/api/settings.api';
import { COUNTRIES } from '../../../core/utils/countries';
import {
  Badge,
  Button,
  Checkbox,
  PageModule,
  Select,
  TextArea,
  TextField,
} from '../../../ui';
import {
  WORK_DAYS,
  currencyOptions,
  timezoneOptions,
} from '../settings.constants';

export interface CompanyFormState {
  name: string;
  email: string;
  currency: string;
  country: string;
  timezone: string;
  work_days: string[];
  shift_start_time: string;
  absence_alert_minutes: string;
  shift_end_time: string;
  grace_period_minutes: string;
  max_late_minutes: string;
  min_session_minutes: string;
  auto_logout_after_minutes: string;
  shift_timezone: string;
  require_company_device: boolean;
  renewal_reminder_days: string;
  renewal_reminder_template: string;
  invoice_name: string;
  invoice_address: string;
  invoice_phone: string;
  invoice_email: string;
  invoice_website: string;
  invoice_tax_number: string;
  invoice_footer: string;
  call_window_start: string;
  call_window_end: string;
}

export interface CompanyTabProps {
  tenant: TenantSettings | null;
  form: CompanyFormState;
  loading: boolean;
  saving: boolean;
  onChange: (updater: (prev: CompanyFormState) => CompanyFormState) => void;
  onRefresh: () => void;
  onSave: () => void;
  logoSaving: boolean;
  onUploadLogo: (file: File) => void;
  onRemoveLogo: () => void;
}

export function CompanyTab({
  tenant,
  form,
  loading,
  saving,
  onChange,
  onRefresh,
  onSave,
  logoSaving,
  onUploadLogo,
  onRemoveLogo,
}: CompanyTabProps) {
  const logoInput = useRef<HTMLInputElement>(null);
  const logo = tenantLogoUrl(tenant);
  /** A text field of the form, by its name. */
  const field = (name: keyof CompanyFormState) => ({
    value: String(form[name]),
    onChange: (e: { target: { value: string } }) => onChange((prev) => ({ ...prev, [name]: e.target.value })),
  });

  const toggleWorkDay = (dayKey: string) => {
    onChange((prev) => {
      const exists = prev.work_days.includes(dayKey);
      if (exists) {
        if (prev.work_days.length <= 1) return prev;
        return { ...prev, work_days: prev.work_days.filter((d) => d !== dayKey) };
      }
      return { ...prev, work_days: [...prev.work_days, dayKey] };
    });
  };

  return (
    <div className="stripe-stack">
      <PageModule
        title="بيانات الشركة والإعدادات العامة"
        subtitle={tenant?.slug ? `المعرّف: ${tenant.slug}` : 'الاسم التجاري والعملة والتوقيت الإداري'}
        headerAction={
          <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={onRefresh} loading={loading}>
            تحديث
          </Button>
        }
      >
        <div className="settings-form-grid">
          <TextField
            label="اسم الشركة / المؤسسة"
            value={form.name}
            onChange={(e) => onChange((p) => ({ ...p, name: e.target.value }))}
          />
          <TextField
            label="البريد الإلكتروني الإداري الرئيسي"
            value={form.email}
            onChange={(e) => onChange((p) => ({ ...p, email: e.target.value }))}
            dir="ltr"
          />
          <Select
            label="الدولة"
            value={form.country}
            onChange={(val) => onChange((p) => ({ ...p, country: val }))}
            options={COUNTRIES.map(({ code, name }) => ({ value: code, label: name }))}
            searchable
            description="الأرقام المكتوبة بلا رمز دولة تُعتبر من هذه الدولة."
          />
          <Select
            label="العملة"
            value={form.currency}
            onChange={(val) => onChange((p) => ({ ...p, currency: val }))}
            options={currencyOptions(form.currency)}
            searchable
            description="عملة الطلبات والفواتير. لا تتغير بعد تسجيل أول طلب."
          />
          <Select
            label="المنطقة الزمنية المعتمدة"
            value={form.timezone}
            onChange={(val) => onChange((p) => ({ ...p, timezone: val }))}
            options={timezoneOptions(form.timezone)}
            searchable
          />
        </div>
      </PageModule>

      <PageModule title="بيانات الفاتورة" subtitle="ما يظهر للعميل في الفاتورة ورسالة البريد. الخانة الفارغة لا تظهر.">
        <div className="company-logo-row">
          <img src={logo ?? '/logo.webp'} alt="شعار الفاتورة" />
          <div>
            <div className="settings-field-heading">شعار الفاتورة</div>
            <div className="field-hint">صورة PNG أو JPG أو WebP حتى 2 ميغابايت.</div>
            <div className="company-logo-actions">
              <input
                ref={logoInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) onUploadLogo(file);
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                icon={<UploadCloud size={14} />}
                loading={logoSaving}
                onClick={() => logoInput.current?.click()}
              >
                تغيير الشعار
              </Button>
              {logo && (
                <Button variant="ghost" size="sm" disabled={logoSaving} onClick={onRemoveLogo}>
                  الرجوع إلى شعار Hala
                </Button>
              )}
            </div>
          </div>
        </div>
        <div className="settings-form-grid">
          <TextField
            label="الاسم على الفاتورة"
            maxLength={255}
            placeholder={form.name}
            description="إذا تُرك فارغاً يظهر اسم الشركة."
            {...field('invoice_name')}
          />
          <TextField label="العنوان" maxLength={500} {...field('invoice_address')} />
          <TextField label="الهاتف" maxLength={100} dir="ltr" {...field('invoice_phone')} />
          <TextField label="البريد الإلكتروني" type="email" dir="ltr" {...field('invoice_email')} />
          <TextField label="الموقع الإلكتروني" maxLength={255} dir="ltr" {...field('invoice_website')} />
          <TextField
            label="الرقم الضريبي أو السجل"
            maxLength={100}
            dir="ltr"
            {...field('invoice_tax_number')}
          />
        </div>
        <div style={{ marginTop: 12 }}>
          <TextArea
            label="نص آخر الفاتورة"
            rows={2}
            maxLength={1000}
            placeholder="مثال: شكراً لتعاملكم معنا"
            {...field('invoice_footer')}
          />
        </div>
        <div className="settings-save-footer">
          <Button variant="primary" icon={<Save size={15} />} loading={saving} onClick={onSave}>
            حفظ بيانات الشركة
          </Button>
        </div>
      </PageModule>

      <div id="shift-policy" tabIndex={-1} className="settings-policy-anchor">
        <PageModule
          title="مواعيد الدوام الرسمي وسياسة الحضور"
          subtitle="أيام العمل وساعات الوردية وفترة السماح واحتساب الحضور عبر أجهزة الشركة"
          headerAction={
            <Badge tone="info" dot={false}>
              وردية عمل منضبطة
            </Badge>
          }
        >
        <div className="settings-stack-lg">
          <div>
            <div className="settings-field-heading">
              أيام العمل الأسبوعية الرسمية (الأيام غير المحددة تُحسب عطلة أسبوعية)
            </div>
            <div className="settings-days-row">
              {WORK_DAYS.map((day) => {
                const active = form.work_days.includes(day.key);
                return (
                  <button
                    key={day.key}
                    type="button"
                    className={`settings-day-pill ${active ? 'active' : ''}`}
                    onClick={() => toggleWorkDay(day.key)}
                  >
                    {active ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                    <span>{day.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="settings-form-grid">
            <TextField
              label="وقت بدء الدوام"
              type="time"
              dir="ltr"
              value={form.shift_start_time}
              onChange={(e) => onChange((p) => ({ ...p, shift_start_time: e.target.value }))}
              description="مثال: 22:00"
            />
            <TextField
              label="وقت انتهاء الدوام"
              type="time"
              dir="ltr"
              value={form.shift_end_time}
              onChange={(e) => onChange((p) => ({ ...p, shift_end_time: e.target.value }))}
              description="تمتد لصباح اليوم التالي (مثال: 07:00)"
            />
            <TextField
              label="فترة السماح (دقائق)"
              type="number"
              dir="ltr"
              value={form.grace_period_minutes}
              onChange={(e) =>
                onChange((p) => ({ ...p, grace_period_minutes: e.target.value }))
              }
            />
            <TextField
              label="تسجيل خروج تلقائي بعد انتهاء الدوام (دقائق)"
              type="number"
              dir="ltr"
              value={form.auto_logout_after_minutes}
              onChange={(e) =>
                onChange((p) => ({ ...p, auto_logout_after_minutes: e.target.value }))
              }
            />
            <TextField
              label="الحد الأقصى للتأخير المحتسب (دقائق)"
              type="number"
              dir="ltr"
              value={form.max_late_minutes}
              onChange={(e) => onChange((p) => ({ ...p, max_late_minutes: e.target.value }))}
            />
            <TextField
              label="الحد الأدنى لمدة الجلسة المحتسبة (دقائق)"
              type="number"
              dir="ltr"
              value={form.min_session_minutes}
              onChange={(e) => onChange((p) => ({ ...p, min_session_minutes: e.target.value }))}
            />
            <TextField
              label="تنبيه المدير بعد غياب الموظف (دقائق)"
              type="number"
              min={0}
              max={480}
              dir="ltr"
              description="غير متصل، أو النظام مفتوح بلا حركة، أثناء ساعات الدوام فقط. من 5 إلى 480، أو 0 لإيقاف التنبيه."
              {...field('absence_alert_minutes')}
            />
            <Select
              label="المنطقة الزمنية للوردية"
              value={form.shift_timezone}
              onChange={(val) => onChange((p) => ({ ...p, shift_timezone: val }))}
              options={timezoneOptions(form.shift_timezone)}
              searchable
            />
          </div>

          <div
            id="call-window"
            style={{
              borderTop: '1px solid var(--stripe-keyline)',
              paddingTop: 14,
              marginTop: 4,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--brand-navy)', marginBottom: 4 }}>
              نافذة الاتصال المسموحة بالعملاء (بتوقيت العميل المحلي)
            </div>
            <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)', marginBottom: 10 }}>
              تُستخدم لتحديد حالة الاتصال في دليل الدول والتوقيت (الافتراضي: 9:00 ص إلى 9:00 م)
            </div>
            <div className="settings-form-grid">
              <TextField
                label="بداية ساعات الاتصال"
                type="time"
                dir="ltr"
                value={form.call_window_start}
                onChange={(e) => onChange((p) => ({ ...p, call_window_start: e.target.value }))}
              />
              <TextField
                label="نهاية ساعات الاتصال"
                type="time"
                dir="ltr"
                value={form.call_window_end}
                onChange={(e) => onChange((p) => ({ ...p, call_window_end: e.target.value }))}
              />
            </div>
          </div>

          <label className="settings-policy-check">
            <Checkbox
              checked={form.require_company_device}
              onChange={(checked) =>
                onChange((p) => ({ ...p, require_company_device: checked }))
              }
              ariaLabel="حصر إثبات الحضور والانصراف على أجهزة الشركة المعتمدة فقط"
            />
            <span>حصر إثبات الحضور والانصراف على أجهزة الشركة المعتمدة فقط</span>
          </label>
        </div>
        </PageModule>
      </div>

      <PageModule
        title="تذكير تجديد الخدمات عبر واتساب"
        subtitle="تخصيص نافذة التنبيه بالأيام وصيغة الرسالة الجاهزة للعملاء"
      >
        <div className="settings-reminder-grid">
          <div className="settings-reminder-days">
            <TextField
              label="نافذة التذكير قبل الانتهاء (أيام)"
              type="number"
              dir="ltr"
              value={form.renewal_reminder_days}
              onChange={(e) =>
                onChange((p) => ({ ...p, renewal_reminder_days: e.target.value }))
              }
              description="الافتراضي: 30 يوماً"
            />
          </div>
          <div className="settings-reminder-template">
            <TextArea
              label="صيغة رسالة التذكير عبر واتساب"
              rows={3}
              value={form.renewal_reminder_template}
              onChange={(e) =>
                onChange((p) => ({ ...p, renewal_reminder_template: e.target.value }))
              }
            />
            <div className="settings-template-vars">
              <span>المتغيرات المتاحة:</span>
              <code>{'{customer_name}'}</code>
              <code>{'{service_name}'}</code>
              <code>{'{expiry_date}'}</code>
              <code>{'{remaining_days}'}</code>
              <code>{'{order_number}'}</code>
            </div>
          </div>
        </div>

        <div className="settings-save-footer">
          <Button
            variant="primary"
            icon={<Save size={15} />}
            loading={saving}
            onClick={onSave}
          >
            حفظ بيانات الشركة
          </Button>
        </div>
      </PageModule>
    </div>
  );
}
