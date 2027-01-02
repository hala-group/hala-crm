import { COUNTRIES } from '../../core/utils/countries';

export type SettingsTab =
  | 'team'
  | 'domains'
  | 'company'
  | 'integrations'
  | 'audit_log'
  | 'devices';

export const ROLE_OPTIONS = [
  { value: 'admin', label: 'مدير النظام' },
  { value: 'sales_supervisor', label: 'مشرف مبيعات' },
  { value: 'sales_rep', label: 'موظف مبيعات' },
  { value: 'tech_support', label: 'دعم فني' },
];

export const ROLE_LABELS: Record<string, string> = {
  admin: 'مدير النظام',
  sales_supervisor: 'مشرف مبيعات',
  sales_rep: 'موظف مبيعات',
  tech_support: 'دعم فني',
};

export const ROLE_DESCRIPTIONS: Array<{
  id: 'admin' | 'sales_supervisor' | 'sales_rep' | 'tech_support';
  title: string;
  description: string;
  tone: 'info' | 'positive' | 'neutral' | 'warning';
}> = [
  {
    id: 'admin',
    title: 'مدير النظام',
    description: 'صلاحيات كاملة لإدارة الفريق، المجالات والخدمات، التكاملات، وسجلات الأمان.',
    tone: 'info',
  },
  {
    id: 'sales_supervisor',
    title: 'مشرف مبيعات',
    description: 'توزيع العملاء المحتملين، متابعة أداء الفريق، وتقارير الحضور والمحادثات.',
    tone: 'warning',
  },
  {
    id: 'sales_rep',
    title: 'موظف مبيعات',
    description: 'إدارة المحادثات المباشرة، إنشاء وتجديد الطلبات، ومتابعة العملاء المحالين.',
    tone: 'neutral',
  },
  {
    id: 'tech_support',
    title: 'دعم فني',
    description: 'متابعة الطلبات وتحديث حالتها والرد على العملاء وحل مشكلاتهم.',
    tone: 'positive',
  },
];

export interface PermissionFeatureRow {
  key: string;
  nameAr: string;
  categoryAr: string;
  adminAllowed: boolean;
  supervisorAllowed: boolean;
  salesAllowed: boolean;
  supportAllowed: boolean;
}

export const INITIAL_PERMISSION_FEATURES: PermissionFeatureRow[] = [
  {
    key: 'dashboard_view',
    nameAr: 'عرض لوحة التحكم والإحصائيات الرئيسية',
    categoryAr: 'لوحة التحكم والتقارير',
    adminAllowed: true,
    supervisorAllowed: true,
    salesAllowed: true,
    supportAllowed: true,
  },
  {
    key: 'leads_manage',
    nameAr: 'إدارة وتوزيع العملاء المحتملين (Leads)',
    categoryAr: 'العملاء والطلبات',
    adminAllowed: true,
    supervisorAllowed: true,
    salesAllowed: true,
    supportAllowed: false,
  },
  {
    key: 'orders_create',
    nameAr: 'إنشاء الطلبات وتجديد الخدمات (Orders)',
    categoryAr: 'العملاء والطلبات',
    adminAllowed: true,
    supervisorAllowed: true,
    salesAllowed: true,
    supportAllowed: true,
  },
  {
    key: 'team_manage',
    nameAr: 'إدارة أعضاء الفريق والصلاحيات والترقيات',
    categoryAr: 'الإدارة والأمان',
    adminAllowed: true,
    supervisorAllowed: false,
    salesAllowed: false,
    supportAllowed: false,
  },
  {
    key: 'integrations_manage',
    nameAr: 'إدارة أرقام واتساب وربطها',
    categoryAr: 'إعدادات النظام والربط',
    adminAllowed: true,
    supervisorAllowed: false,
    salesAllowed: false,
    supportAllowed: false,
  },
  {
    key: 'audit_log_view',
    nameAr: 'استعراض سجلات الأنشطة والأمان الحساسة',
    categoryAr: 'الإدارة والأمان',
    adminAllowed: true,
    supervisorAllowed: true,
    salesAllowed: false,
    supportAllowed: false,
  },
];

const currencyNames = new Intl.DisplayNames(['ar'], { type: 'currency' });
const CURRENCIES = 'EGP SAR AED KWD QAR BHD OMR JOD IQD LBP SYP YER SDG LYD TND DZD MAD TRY USD EUR GBP CAD'.split(' ');

/** Currencies to choose from, with the one in use even when it is not a usual one. */
export const currencyOptions = (current?: string) =>
  [...new Set([...CURRENCIES, ...(current ? [current] : [])])].map((code) => ({
    value: code,
    label: `${currencyNames.of(code)} (${code})`,
  }));

/** Time zones of the countries, with the one in use even when it is of none of them. */
export const timezoneOptions = (current: string) => {
  const zones = new Map(COUNTRIES.map(({ timezone, name }) => [timezone, `توقيت ${name} (${timezone})`]));
  if (current && !zones.has(current)) zones.set(current, current);
  return [...zones].map(([value, label]) => ({ value, label }));
};

export const WORK_DAYS = [
  { key: 'sunday', label: 'الأحد' },
  { key: 'monday', label: 'الإثنين' },
  { key: 'tuesday', label: 'الثلاثاء' },
  { key: 'wednesday', label: 'الأربعاء' },
  { key: 'thursday', label: 'الخميس' },
  { key: 'friday', label: 'الجمعة' },
  { key: 'saturday', label: 'السبت' },
];

export const AUDIT_MODULES = [
  { key: 'all', label: 'الكل' },
  { key: 'orders', label: 'الطلبات' },
  { key: 'leads', label: 'العملاء المحتملين' },
  { key: 'directory', label: 'الشركات والأفراد' },
  { key: 'emails', label: 'البريد الوارد' },
  { key: 'calendar', label: 'تقويم جوجل' },
  { key: 'tasks', label: 'المهام' },
  { key: 'announcements', label: 'إعلانات الإدارة' },
  { key: 'passwords', label: 'كلمات المرور' },
  { key: 'users', label: 'المستخدمين' },
  { key: 'domains', label: 'المجالات والخدمات' },
  { key: 'devices', label: 'الأجهزة' },
  { key: 'reports', label: 'التقارير' },
  { key: 'settings', label: 'الشركة' },
  { key: 'auth', label: 'تسجيل الدخول' },
];

export const AUDIT_ACTION_OPTIONS = [
  { value: 'all', label: 'كافة العمليات' },
  { value: 'CREATE', label: 'إنشاء (CREATE)' },
  { value: 'UPDATE', label: 'تعديل (UPDATE)' },
  { value: 'DELETE', label: 'حذف (DELETE)' },
  { value: 'STAGE_CHANGE', label: 'تغيير مرحلة (STAGE_CHANGE)' },
  { value: 'ASSIGN', label: 'إسناد / ترحيل (ASSIGN)' },
  { value: 'STATUS_CHANGE', label: 'تغيير حالة (STATUS_CHANGE)' },
  { value: 'LOGIN', label: 'تسجيل دخول (LOGIN)' },
  { value: 'FAILED_LOGIN', label: 'دخول فاشل (FAILED_LOGIN)' },
  { value: 'EMAIL_SENT', label: 'إرسال بريد (EMAIL_SENT)' },
  { value: 'VIEW', label: 'عرض كلمة مرور (VIEW)' },
  { value: 'EXPORT', label: 'تصدير ملف (EXPORT)' },
  { value: 'DEVICE_AUTH', label: 'توثيق جهاز (DEVICE_AUTH)' },
];

export const AUDIT_MODULE_LABELS: Record<string, string> = {
  orders: 'الطلبات',
  leads: 'العملاء المحتملين',
  directory: 'الشركات والأفراد',
  emails: 'البريد الوارد',
  users: 'المستخدمين',
  domains: 'المجالات والخدمات',
  devices: 'الأجهزة',
  reports: 'التقارير',
  auth: 'تسجيل الدخول',
  settings: 'الشركة',
  whatsapp: 'واتساب',
  calendar: 'تقويم جوجل',
  tasks: 'المهام',
  announcements: 'إعلانات الإدارة',
  passwords: 'كلمات المرور',
};

export function getAuditActionMeta(action: string): {
  label: string;
  tone: 'positive' | 'warning' | 'critical' | 'info' | 'neutral';
} {
  const key = (action || '').toUpperCase();
  switch (key) {
    case 'CREATE':
      return { label: 'إنشاء', tone: 'positive' };
    case 'UPDATE':
    case 'STAGE_CHANGE':
    case 'STATUS_CHANGE':
      return { label: key === 'STAGE_CHANGE' ? 'تغيير مرحلة' : key === 'STATUS_CHANGE' ? 'تغيير حالة' : 'تعديل', tone: 'info' };
    case 'DELETE':
      return { label: 'حذف', tone: 'critical' };
    case 'ASSIGN':
      return { label: 'إسناد / ترحيل', tone: 'warning' };
    case 'LOGIN':
      return { label: 'تسجيل دخول', tone: 'neutral' };
    case 'FAILED_LOGIN':
      return { label: 'دخول فاشل', tone: 'critical' };
    case 'DEVICE_AUTH':
      return { label: 'توثيق جهاز', tone: 'warning' };
    case 'VIEW':
      return { label: 'عرض', tone: 'warning' };
    case 'EXPORT':
      return { label: 'تصدير ملف', tone: 'warning' };
    case 'EMAIL_SENT':
      return { label: 'إرسال بريد', tone: 'positive' };
    default:
      return { label: action || 'عملية', tone: 'neutral' };
  }
}

export const FIELD_LABELS_AR: Record<string, string> = {
  name: 'الاسم',
  email: 'البريد الإلكتروني',
  phone: 'رقم الهاتف',
  role: 'الدور الوظيفي',
  is_active: 'حالة التفعيل',
  is_test_account: 'حساب تجريبي',
  supervisor_id: 'المشرف المباشر',
  stage: 'المرحلة',
  status: 'الحالة',
  assigned_to: 'الموظف المسؤول',
  price: 'السعر',
  duration_months: 'المدة (أشهر)',
  items: 'الخدمات',
  total_amount: 'الإجمالي',
  amount: 'المبلغ',
  payment_method: 'طريقة الدفع',
  notes: 'الملاحظات',
  currency: 'العملة',
  country: 'الدولة',
  timezone: 'المنطقة الزمنية',
  logo_url: 'الشعار',
  invoice_name: 'الاسم على الفاتورة',
  invoice_address: 'عنوان الفاتورة',
  invoice_phone: 'هاتف الفاتورة',
  invoice_email: 'بريد الفاتورة',
  invoice_website: 'موقع الفاتورة',
  invoice_tax_number: 'الرقم الضريبي',
  invoice_footer: 'نص آخر الفاتورة',
  renewal_reminder_days: 'أيام تذكير التجديد',
  renewal_reminder_template: 'رسالة تذكير التجديد',
  expires_at: 'تاريخ الانتهاء',
  is_company_device: 'جهاز شركة',
  shift_start_time: 'بداية الوردية',
  shift_end_time: 'نهاية الوردية',
  grace_period_minutes: 'فترة السماح',
  max_late_minutes: 'أقصى تأخير محتسب',
  min_session_minutes: 'أقل مدة جلسة',
  absence_alert_minutes: 'مدة الغياب قبل التنبيه',
};
