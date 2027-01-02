import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Building2,
  History,
  Laptop,
  Plug,
  Shapes,
  Users,
} from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { getUserDomains, setUserDomains } from '../../core/api/domains.api';
import {
  approveUserDevice,
  createUser,
  createWhatsAppAccount,
  deleteUser,
  deleteWhatsAppAccount,
  exportAuditLogsCsv,
  getAuditLogStats,
  getTenantSettings,
  getUserDevices,
  getWhatsAppNumbers,
  rejectUserDevice,
  removeTenantLogo,
  renameUserDevice,
  resetUserPassword,
  revokeUserDevice,
  searchAuditLogs,
  setUserStatus,
  toggleCompanyDevice,
  updateTenantSettings,
  uploadTenantLogo,
  updateUser,
  updateWhatsAppAccount,
  type AuditLogItem,
  type AuditLogPaginationMeta,
  type AuditLogSearchFilters,
  type AuditLogStats,
  type TenantSettings,
  type UserDeviceItem,
  unlinkWhatsAppAccount,
  type WhatsAppAccountInput,
  type WhatsAppAccountItem,
} from '../../core/api/settings.api';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useAuth } from '../../core/context/AuthContext';
import { useCompany } from '../../core/context/CompanyContext';
import { useDomains } from '../../core/context/DomainContext';
import { WHATSAPP_ACCOUNT_EVENT } from '../../core/context/RealtimeContext';
import {
  DEFAULT_CALL_WINDOW,
  readCallWindowConfig,
  saveCallWindowConfig,
} from '../../core/utils/call-window-config';
import { Alert, Badge } from '../../ui';
import { AuditDetailDrawer } from './modals/AuditDiffModal';
import { ConfirmActionModal } from './modals/ConfirmActionModal';
import { WhatsAppAccountModal } from './modals/IntegrationModals';
import { WhatsAppLinkModal } from './modals/WhatsAppLinkModal';
import {
  AssignSupervisorModal,
  ChangeRoleModal,
  MemberDetailsDrawer,
  PermissionsMatrixDrawer,
  ReassignDataModal,
  ResetPasswordModal,
  UserFormModal,
  type UserFormState,
} from './modals/TeamModals';
import { DEFAULT_COMPANY } from '../../core/utils/company';
import { DEFAULT_RENEWAL_TEMPLATE } from '../../core/utils/renewal-reminder';
import type { SettingsTab } from './settings.constants';
import { AuditLogTab } from './tabs/AuditLogTab';
import { CompanyTab, type CompanyFormState } from './tabs/CompanyTab';
import { DevicesTab } from './tabs/DevicesTab';
import { DomainsTab } from './tabs/DomainsTab';
import { IntegrationsTab } from './tabs/IntegrationsTab';
import { TeamTab } from './tabs/TeamTab';

const VALID_TABS: SettingsTab[] = [
  'team',
  'domains',
  'company',
  'integrations',
  'audit_log',
  'devices',
];

const PRESENCE_REFRESH_MS = 30_000;

const DEFAULT_COMPANY_FORM: CompanyFormState = {
  name: '',
  email: '',
  currency: DEFAULT_COMPANY.currency,
  country: DEFAULT_COMPANY.country,
  timezone: DEFAULT_COMPANY.timezone,
  work_days: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday'],
  shift_start_time: '09:00',
  shift_end_time: '17:00',
  grace_period_minutes: '15',
  max_late_minutes: '120',
  min_session_minutes: '15',
  auto_logout_after_minutes: '60',
  absence_alert_minutes: '30',
  shift_timezone: DEFAULT_COMPANY.timezone,
  require_company_device: false,
  renewal_reminder_days: String(DEFAULT_COMPANY.renewalDays),
  renewal_reminder_template: DEFAULT_RENEWAL_TEMPLATE,
  invoice_name: '',
  invoice_address: '',
  invoice_phone: '',
  invoice_email: '',
  invoice_website: '',
  invoice_tax_number: '',
  invoice_footer: '',
  call_window_start: DEFAULT_CALL_WINDOW.startTime,
  call_window_end: DEFAULT_CALL_WINDOW.endTime,
};

const DEFAULT_USER_FORM: UserFormState = {
  name: '',
  email: '',
  password: '',
  phone: '',
  role: 'sales_rep',
  supervisor_id: '',
  is_test_account: false,
  working_hours: null,
  domains: [],
};

const DEFAULT_AUDIT_FILTERS: AuditLogSearchFilters = {
  page: 1,
  pageSize: 25,
};

interface ConfirmState {
  title: string;
  message: string;
  confirmText: string;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
}

export function SettingsPage() {
  const { tenantId } = useAuth();
  const { defaultId: defaultDomainId, load: loadDomains } = useDomains();
  const { reload: reloadCompany } = useCompany();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const rawTab = searchParams.get('tab') as SettingsTab | null;
  const activeTab: SettingsTab = rawTab && VALID_TABS.includes(rawTab) ? rawTab : 'team';

  const setActiveTab = useCallback(
    (tab: SettingsTab) => {
      setSearchParams({ tab }, { replace: true });
      setError(null);
    },
    [setSearchParams],
  );

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 4000);
  }, []);

  // Confirm Dialog
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const runConfirmAction = async () => {
    if (!confirmState) return;
    setConfirmLoading(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmLoading(false);
    }
  };

  // ==================== TEAM STATE ====================
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<TeamUser | null>(null);
  const [userForm, setUserForm] = useState<UserFormState>(DEFAULT_USER_FORM);
  const [userSaving, setUserSaving] = useState(false);
  const editedUserRef = useRef<string | null>(null);

  const [resetModalUser, setResetModalUser] = useState<TeamUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetSaving, setResetSaving] = useState(false);

  const [permissionsModalOpen, setPermissionsModalOpen] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignSourceId, setReassignSourceId] = useState<string | undefined>(undefined);
  const [selectedMember, setSelectedMember] = useState<TeamUser | null>(null);
  const [roleModalUser, setRoleModalUser] = useState<TeamUser | null>(null);
  const [roleModalSaving, setRoleModalSaving] = useState(false);
  const [supervisorModalUser, setSupervisorModalUser] = useState<TeamUser | null>(null);
  const [supervisorModalSaving, setSupervisorModalSaving] = useState(false);

  // ==================== COMPANY STATE ====================
  const [tenant, setTenant] = useState<TenantSettings | null>(null);
  const [companyLoading, setCompanyLoading] = useState(false);
  const [companySaving, setCompanySaving] = useState(false);
  const [logoSaving, setLogoSaving] = useState(false);
  const [companyForm, setCompanyForm] = useState<CompanyFormState>(DEFAULT_COMPANY_FORM);

  // ==================== INTEGRATIONS STATE ====================
  const [whatsappAccounts, setWhatsappAccounts] = useState<WhatsAppAccountItem[]>([]);
  const [whatsappLoading, setWhatsappLoading] = useState(false);
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [editingWaAccount, setEditingWaAccount] = useState<WhatsAppAccountItem | null>(null);
  const [newWaDomainId, setNewWaDomainId] = useState('');
  const [waSaving, setWaSaving] = useState(false);
  const [engineRunning, setEngineRunning] = useState(true);
  const [linkingWaAccount, setLinkingWaAccount] = useState<WhatsAppAccountItem | null>(null);

  // ==================== DEVICES STATE ====================
  const [devices, setDevices] = useState<UserDeviceItem[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);

  // ==================== AUDIT LOG STATE ====================
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [auditMeta, setAuditMeta] = useState<AuditLogPaginationMeta>({
    total: 0,
    page: 1,
    pageSize: 25,
    totalPages: 1,
  });
  const [auditStats, setAuditStats] = useState<AuditLogStats | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditExporting, setAuditExporting] = useState(false);
  const [auditFilters, setAuditFilters] = useState<AuditLogSearchFilters>(DEFAULT_AUDIT_FILTERS);
  const [selectedAuditLog, setSelectedAuditLog] = useState<AuditLogItem | null>(null);

  // ==================== LOADERS ====================
  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      const list = await getUsers();
      setUsers(list);
    } catch {
      setError('تعذر تحميل قائمة أعضاء الفريق.');
    } finally {
      setUsersLoading(false);
    }
  }, []);

  // Keeps "connected now" in the list of the team up to date while it is on the screen.
  useEffect(() => {
    if (activeTab !== 'team') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') getUsers().then(setUsers).catch(() => {});
    }, PRESENCE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [activeTab]);

  const loadCompany = useCallback(async () => {
    setCompanyLoading(true);
    try {
      const t = await getTenantSettings();
      setTenant(t);
      setCompanyForm({
        name: t.name || '',
        email: t.email || '',
        currency: t.currency || DEFAULT_COMPANY.currency,
        country: t.country || DEFAULT_COMPANY.country,
        timezone: t.timezone || DEFAULT_COMPANY.timezone,
        work_days:
          Array.isArray(t.work_days) && t.work_days.length > 0
            ? t.work_days
            : DEFAULT_COMPANY_FORM.work_days,
        shift_start_time: (t.shift_start_time || '09:00').slice(0, 5),
        shift_end_time: (t.shift_end_time || '17:00').slice(0, 5),
        grace_period_minutes: String(t.grace_period_minutes ?? 15),
        max_late_minutes: String(t.max_late_minutes ?? 120),
        min_session_minutes: String(t.min_session_minutes ?? 15),
        auto_logout_after_minutes: String(t.auto_logout_after_minutes ?? 60),
        absence_alert_minutes: String(t.absence_alert_minutes ?? 30),
        shift_timezone: t.shift_timezone || DEFAULT_COMPANY.timezone,
        require_company_device: Boolean(t.require_company_device),
        renewal_reminder_days: String(t.renewal_reminder_days ?? DEFAULT_COMPANY.renewalDays),
        renewal_reminder_template: t.renewal_reminder_template || DEFAULT_RENEWAL_TEMPLATE,
        invoice_name: t.invoice_name || '',
        invoice_address: t.invoice_address || '',
        invoice_phone: t.invoice_phone || '',
        invoice_email: t.invoice_email || '',
        invoice_website: t.invoice_website || '',
        invoice_tax_number: t.invoice_tax_number || '',
        invoice_footer: t.invoice_footer || '',
        call_window_start: readCallWindowConfig(tenantId).startTime,
        call_window_end: readCallWindowConfig(tenantId).endTime,
      });
    } catch {
      setError('تعذر تحميل بيانات الشركة.');
    } finally {
      setCompanyLoading(false);
    }
  }, []);

  const refreshWhatsApp = useCallback(async () => {
    const { data, engine_running } = await getWhatsAppNumbers();
    setWhatsappAccounts(data);
    setEngineRunning(engine_running);
  }, []);

  // The engine reports when a number connects or loses its connection.
  useEffect(() => {
    const onChange = () => void refreshWhatsApp().catch(() => undefined);
    window.addEventListener(WHATSAPP_ACCOUNT_EVENT, onChange);
    return () => window.removeEventListener(WHATSAPP_ACCOUNT_EVENT, onChange);
  }, [refreshWhatsApp]);

  const loadIntegrations = useCallback(async () => {
    setWhatsappLoading(true);
    try {
      await refreshWhatsApp();
    } catch {
      setError('تعذر تحميل إعدادات الربط والتكاملات.');
    } finally {
      setWhatsappLoading(false);
    }
  }, [refreshWhatsApp]);

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true);
    try {
      setDevices(await getUserDevices());
    } catch {
      setError('تعذر تحميل الأجهزة المعتمدة.');
    } finally {
      setDevicesLoading(false);
    }
  }, []);

  const loadAuditData = useCallback(async (filters: AuditLogSearchFilters) => {
    setAuditLoading(true);
    try {
      const [searchRes, statsRes] = await Promise.all([
        searchAuditLogs(filters),
        getAuditLogStats().catch(() => null),
      ]);
      setAuditLogs(searchRes.data || []);
      if (searchRes.meta) setAuditMeta(searchRes.meta);
      if (statsRes) setAuditStats(statsRes);
    } catch {
      setError('تعذر تحميل سجلات الأنشطة والأمان.');
    } finally {
      setAuditLoading(false);
    }
  }, []);

  // Load devices badge count cleanly on mount & tab switches
  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (activeTab === 'team') {
      void loadUsers();
      void loadCompany();
      void loadIntegrations();
    } else if (activeTab === 'domains') {
      void loadIntegrations();
      if (users.length === 0) void loadUsers();
    } else if (activeTab === 'company') void loadCompany();
    else if (activeTab === 'integrations') {
      void loadIntegrations();
      if (users.length === 0) void loadUsers();
    } else if (activeTab === 'devices') void loadDevices();
    else if (activeTab === 'audit_log') {
      if (users.length === 0) void loadUsers();
    }
  }, [
    activeTab,
    loadUsers,
    loadCompany,
    loadIntegrations,
    loadDevices,
    users.length,
  ]);

  useEffect(() => {
    if (activeTab === 'audit_log') {
      void loadAuditData(auditFilters);
    }
  }, [activeTab, auditFilters, loadAuditData]);

  // ==================== TEAM HANDLERS ====================
  const supervisorOptions = useMemo(
    () => [
      { value: '', label: 'بدون مشرف مباشر' },
      ...users
        .filter((u) => u.role === 'admin' || u.role === 'sales_supervisor')
        .map((u) => ({ value: u.id, label: u.name })),
    ],
    [users],
  );

  const companyHours = {
    work_days: tenant?.work_days?.length ? tenant.work_days : DEFAULT_COMPANY_FORM.work_days,
    start_time: (tenant?.shift_start_time || DEFAULT_COMPANY_FORM.shift_start_time).slice(0, 5),
    end_time: (tenant?.shift_end_time || DEFAULT_COMPANY_FORM.shift_end_time).slice(0, 5),
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setError(null);
    setUserForm(DEFAULT_USER_FORM);
    editedUserRef.current = null;
    setUserModalOpen(true);
  };

  const openEditUser = (u: TeamUser) => {
    setEditingUser(u);
    setError(null);
    setUserForm({
      name: u.name,
      email: u.email,
      password: '',
      phone: u.phone || '',
      role: u.role,
      supervisor_id: u.supervisor_id || '',
      is_test_account: Boolean(u.is_test_account),
      working_hours: u.working_hours ?? null,
      domains: null,
    });
    setUserModalOpen(true);
    editedUserRef.current = u.id;
    getUserDomains(u.id)
      .then((domains) => {
        if (editedUserRef.current === u.id) setUserForm((prev) => ({ ...prev, domains }));
      })
      .catch((err) => {
        if (editedUserRef.current === u.id) setError(apiErrorMessage(err, 'تعذر تحميل مجالات المستخدم.'));
      });
  };

  const saveUserDomains = async (userId: string) => {
    if (userForm.role === 'admin' || !userForm.domains) return;
    await setUserDomains(
      userId,
      userForm.domains.map(({ domain_id, all_accounts, account_ids }) => ({ domain_id, all_accounts, account_ids })),
    );
    void loadDomains();
  };

  const handleSaveUser = async () => {
    if (!userForm.name.trim() || !userForm.email.trim()) {
      setError('الاسم والبريد الإلكتروني مطلوبان.');
      return;
    }
    if (!editingUser && userForm.password.trim().length < 6) {
      setError('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
      return;
    }
    const hours = userForm.role === 'admin' ? null : userForm.working_hours;
    if (hours && (!hours.start_time || !hours.end_time || hours.start_time === hours.end_time)) {
      setError('حدد بداية الدوام ونهايته، ولا يكونان نفس الوقت.');
      return;
    }
    setUserSaving(true);
    setError(null);
    try {
      if (editingUser) {
        const updated = await updateUser(editingUser.id, {
          name: userForm.name.trim(),
          email: userForm.email.trim(),
          role: userForm.role,
          phone: userForm.phone.trim() || null,
          supervisor_id: userForm.role === 'sales_rep' ? userForm.supervisor_id || null : null,
          is_test_account: userForm.is_test_account,
          working_hours: userForm.role === 'admin' ? null : userForm.working_hours,
        });
        setUsers((prev) => prev.map((u) => (u.id === editingUser.id ? updated : u)));
        setSelectedMember((prev) => (prev?.id === editingUser.id ? updated : prev));
        await saveUserDomains(editingUser.id);
        flashNotice('تم تحديث بيانات الموظف بنجاح.');
      } else {
        const created = await createUser({
          name: userForm.name.trim(),
          email: userForm.email.trim(),
          password: userForm.password,
          role: userForm.role,
          phone: userForm.phone.trim() || undefined,
          supervisor_id:
            userForm.role === 'sales_rep' && userForm.supervisor_id
              ? userForm.supervisor_id
              : null,
          is_test_account: userForm.is_test_account,
          working_hours: userForm.role === 'admin' ? null : userForm.working_hours,
        });
        setUsers((prev) => [created, ...prev]);
        try {
          await saveUserDomains(created.id);
        } catch (err) {
          // The member exists now, so the form closes: saving again would add the same email twice.
          setUserModalOpen(false);
          setError(
            `تمت إضافة "${created.name}" لكن تعذر حفظ مجالاته: ${apiErrorMessage(err, 'حدث خطأ غير متوقع')}. افتح بياناته وحددها من جديد.`,
          );
          return;
        }
        flashNotice('تم إضافة عضو الفريق الجديد.');
      }
      setUserModalOpen(false);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ بيانات الموظف. تحقق من عدم تكرار البريد الإلكتروني.'));
    } finally {
      setUserSaving(false);
    }
  };

  const handleDeactivateOrActivateUser = (u: TeamUser) => {
    if (!u.is_active) {
      void (async () => {
        try {
          const updated = await setUserStatus(u.id, true);
          setUsers((prev) => prev.map((item) => (item.id === u.id ? updated : item)));
          setSelectedMember((prev) => (prev?.id === u.id ? updated : prev));
          flashNotice(`تم تفعيل حساب ${u.name}.`);
        } catch {
          setError('تعذر تغيير حالة الحساب.');
        }
      })();
      return;
    }
    setConfirmState({
      title: 'إيقاف العضو',
      message: `هل أنت متأكد من إيقاف حساب "${u.name}"؟ لن يتمكن من تسجيل الدخول حتى تتم إعادة تفعيله.`,
      confirmText: 'إيقاف العضو',
      destructive: true,
      onConfirm: async () => {
        try {
          const updated = await setUserStatus(u.id, false);
          setUsers((prev) => prev.map((item) => (item.id === u.id ? updated : item)));
          setSelectedMember((prev) => (prev?.id === u.id ? updated : prev));
          flashNotice(`تم إيقاف حساب ${u.name}.`);
        } catch {
          setError('تعذر إيقاف الحساب.');
        }
      },
    });
  };

  const handleSaveRole = async (u: TeamUser, newRole: string) => {
    setRoleModalSaving(true);
    setError(null);
    try {
      const updated = await updateUser(u.id, { role: newRole });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? updated : item)));
      setSelectedMember((prev) => (prev?.id === u.id ? updated : prev));
      setRoleModalUser(null);
      flashNotice(`تم تحديث دور ${u.name}.`);
    } catch {
      setError('تعذر تعديل الدور الوظيفي.');
    } finally {
      setRoleModalSaving(false);
    }
  };

  const handleSaveSupervisor = async (u: TeamUser, supervisorId: string | null) => {
    setSupervisorModalSaving(true);
    setError(null);
    try {
      const updated = await updateUser(u.id, { supervisor_id: supervisorId });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? updated : item)));
      setSelectedMember((prev) => (prev?.id === u.id ? updated : prev));
      setSupervisorModalUser(null);
      flashNotice(`تم تحديث المشرف المباشر لـ ${u.name}.`);
    } catch {
      setError('تعذر تعيين المشرف المباشر.');
    } finally {
      setSupervisorModalSaving(false);
    }
  };

  const handleToggleTestAccount = async (u: TeamUser) => {
    const nextFlag = !u.is_test_account;
    setError(null);
    try {
      const updated = await updateUser(u.id, { is_test_account: nextFlag });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? updated : item)));
      setSelectedMember((prev) => (prev?.id === u.id ? updated : prev));
      flashNotice(
        nextFlag
          ? `تم تعليم ${u.name} كحساب تجريبي.`
          : `تمت إزالة علامة الحساب التجريبي عن ${u.name}.`,
      );
    } catch {
      setError('تعذر تحديث حالة الحساب التجريبي.');
    }
  };

  const handleDeleteUser = (u: TeamUser) => {
    setConfirmState({
      title: 'حذف عضو الفريق',
      message: `هل أنت متأكد من حذف الموظف "${u.name}" نهائياً؟ يفضّل ترحيل عملائه وطلباته قبل الحذف.`,
      confirmText: 'حذف الموظف',
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteUser(u.id);
          setUsers((prev) => prev.filter((item) => item.id !== u.id));
          flashNotice(`تم حذف الموظف "${u.name}".`);
        } catch {
          setError('تعذر حذف الموظف. قد يكون مرتبطاً بسجلات مالية أو طلبات.');
        }
      },
    });
  };

  const handleResetPassword = async () => {
    if (!resetModalUser || newPassword.trim().length < 6) {
      setError('كلمة المرور الجديدة يجب أن لا تقل عن 6 أحرف.');
      return;
    }
    setResetSaving(true);
    setError(null);
    try {
      await resetUserPassword(resetModalUser.id, newPassword.trim());
      setResetModalUser(null);
      setNewPassword('');
      flashNotice('تم تحديث كلمة المرور بنجاح.');
    } catch {
      setError('تعذر إعادة تعيين كلمة المرور.');
    } finally {
      setResetSaving(false);
    }
  };

  // ==================== COMPANY HANDLER ====================
  const handleSaveCompany = async () => {
    if (!companyForm.name.trim()) {
      setError('اسم الشركة مطلوب.');
      return;
    }
    const reminderDays = Number(companyForm.renewal_reminder_days);
    if (!(Number.isInteger(reminderDays) && reminderDays >= 1 && reminderDays <= 365)) {
      setError('أيام التذكير قبل الانتهاء يجب أن تكون عدداً من 1 إلى 365.');
      return;
    }
    const absenceMinutes = Number(companyForm.absence_alert_minutes);
    const isAbsenceValid = Number.isInteger(absenceMinutes) && absenceMinutes >= 5 && absenceMinutes <= 480;
    if (!companyForm.absence_alert_minutes.trim() || (absenceMinutes !== 0 && !isAbsenceValid)) {
      setError('مدة غياب الموظف قبل التنبيه تكون من 5 إلى 480 دقيقة، أو 0 لإيقاف التنبيه.');
      return;
    }
    setCompanySaving(true);
    setError(null);
    try {
      const updated = await updateTenantSettings({
        name: companyForm.name.trim(),
        email: companyForm.email.trim() || null,
        currency: companyForm.currency,
        country: companyForm.country,
        timezone: companyForm.timezone,
        work_days: companyForm.work_days,
        shift_start_time: companyForm.shift_start_time,
        shift_end_time: companyForm.shift_end_time,
        grace_period_minutes: Number(companyForm.grace_period_minutes) || 0,
        max_late_minutes: Number(companyForm.max_late_minutes) || 0,
        min_session_minutes: Number(companyForm.min_session_minutes) || 0,
        auto_logout_after_minutes: Number(companyForm.auto_logout_after_minutes) || 0,
        absence_alert_minutes: absenceMinutes,
        shift_timezone: companyForm.shift_timezone,
        require_company_device: companyForm.require_company_device,
        renewal_reminder_days: reminderDays,
        renewal_reminder_template: companyForm.renewal_reminder_template.trim(),
        invoice_name: companyForm.invoice_name.trim(),
        invoice_address: companyForm.invoice_address.trim(),
        invoice_phone: companyForm.invoice_phone.trim(),
        invoice_email: companyForm.invoice_email.trim(),
        invoice_website: companyForm.invoice_website.trim(),
        invoice_tax_number: companyForm.invoice_tax_number.trim(),
        invoice_footer: companyForm.invoice_footer.trim(),
      });
      setTenant(updated);
      saveCallWindowConfig(
        {
          startTime: companyForm.call_window_start,
          endTime: companyForm.call_window_end,
        },
        tenantId,
      );
      await reloadCompany();
      flashNotice('تم حفظ إعدادات الشركة والدوام والتنبيهات بنجاح.');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ إعدادات الشركة.'));
    } finally {
      setCompanySaving(false);
    }
  };

  const changeLogo = async (change: () => Promise<TenantSettings>, message: string) => {
    setLogoSaving(true);
    setError(null);
    try {
      setTenant(await change());
      flashNotice(message);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تغيير الشعار.'));
    } finally {
      setLogoSaving(false);
    }
  };

  // ==================== INTEGRATIONS HANDLERS ====================
  const openAddWhatsApp = (domainId = defaultDomainId) => {
    setEditingWaAccount(null);
    setNewWaDomainId(domainId);
    setError(null);
    setWaModalOpen(true);
  };

  const openEditWhatsApp = (acc: WhatsAppAccountItem) => {
    setEditingWaAccount(acc);
    setError(null);
    setWaModalOpen(true);
  };

  const handleSaveWhatsApp = async (dto: WhatsAppAccountInput) => {
    setWaSaving(true);
    setError(null);
    try {
      if (editingWaAccount) {
        await updateWhatsAppAccount(editingWaAccount.id, dto);
        flashNotice('تم تحديث رقم واتساب بنجاح.');
      } else {
        setLinkingWaAccount(await createWhatsAppAccount(dto));
      }
      setWaModalOpen(false);
      await refreshWhatsApp();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ رقم واتساب.'));
    } finally {
      setWaSaving(false);
    }
  };

  const handleUnlinkWhatsApp = (acc: WhatsAppAccountItem) => {
    setConfirmState({
      title: 'فصل الرقم عن الهاتف',
      message: `لن تصل رسائل "${acc.name}" إلى النظام بعد الفصل حتى تمسح رمزاً جديداً. تبقى المحادثات السابقة كما هي.`,
      confirmText: 'فصل الرقم',
      destructive: true,
      onConfirm: async () => {
        try {
          await unlinkWhatsAppAccount(acc.id);
          await refreshWhatsApp();
        } catch (err) {
          setError(apiErrorMessage(err, 'تعذر فصل الرقم.'));
        }
      },
    });
  };

  const handleSetDefaultWhatsApp = async (acc: WhatsAppAccountItem) => {
    try {
      await updateWhatsAppAccount(acc.id, { is_default: true });
      await refreshWhatsApp();
      flashNotice(`تم تعيين "${acc.name}" كرقم افتراضي.`);
    } catch {
      setError('تعذر تعيين الرقم الافتراضي.');
    }
  };

  const handleDeleteWhatsApp = (acc: WhatsAppAccountItem) => {
    setConfirmState({
      title: 'حذف رقم واتساب',
      message: `هل تريد حذف رقم واتساب "${acc.name}"؟`,
      confirmText: 'حذف الرقم',
      destructive: true,
      onConfirm: async () => {
        try {
          await deleteWhatsAppAccount(acc.id);
          setWhatsappAccounts((prev) => prev.filter((item) => item.id !== acc.id));
          flashNotice('تم حذف رقم واتساب.');
        } catch (err) {
          setError(apiErrorMessage(err, 'تعذر حذف رقم واتساب.'));
        }
      },
    });
  };

  // ==================== DEVICES HANDLERS ====================
  const handleApproveDevice = async (d: UserDeviceItem, isCompanyDevice: boolean) => {
    try {
      const updated = await approveUserDevice(d.id, isCompanyDevice);
      setDevices((prev) => prev.map((item) => (item.id === d.id ? updated : item)));
      flashNotice(`تم اعتماد الجهاز "${d.device_name}".`);
    } catch {
      setError('تعذر اعتماد الجهاز.');
    }
  };

  const handleRejectDevice = (d: UserDeviceItem) => {
    setConfirmState({
      title: 'رفض طلب الجهاز',
      message: `هل تريد رفض طلب تسجيل الدخول من الجهاز "${d.device_name}" للموظف ${d.user?.name || ''}؟`,
      confirmText: 'رفض الجهاز',
      destructive: true,
      onConfirm: async () => {
        try {
          const updated = await rejectUserDevice(d.id);
          setDevices((prev) => prev.map((item) => (item.id === d.id ? updated : item)));
          flashNotice('تم رفض الجهاز.');
        } catch {
          setError('تعذر رفض الجهاز.');
        }
      },
    });
  };

  const handleRevokeDevice = (d: UserDeviceItem) => {
    setConfirmState({
      title: 'سحب صلاحية الجهاز',
      message: `سيتم منع الجهاز "${d.device_name}" من الوصول للنظام حتى يُعتمد مجدداً. هل تريد المتابعة؟`,
      confirmText: 'سحب الصلاحية',
      destructive: true,
      onConfirm: async () => {
        try {
          const updated = await revokeUserDevice(d.id);
          setDevices((prev) => prev.map((item) => (item.id === d.id ? updated : item)));
          flashNotice('تم سحب صلاحية الجهاز.');
        } catch {
          setError('تعذر سحب صلاحية الجهاز.');
        }
      },
    });
  };

  const handleToggleCompanyDevice = async (d: UserDeviceItem) => {
    try {
      const updated = await toggleCompanyDevice(d.id, !d.is_company_device);
      setDevices((prev) => prev.map((item) => (item.id === d.id ? updated : item)));
      flashNotice(
        updated.is_company_device
          ? `تم تعيين "${d.device_name}" كجهاز شركة.`
          : `تم تحويل "${d.device_name}" إلى جهاز شخصي.`,
      );
    } catch {
      setError('تعذر تحديث ملكية الجهاز.');
    }
  };

  const handleRenameDevice = async (d: UserDeviceItem, newName: string) => {
    setError(null);
    try {
      const updated = await renameUserDevice(d.id, newName);
      setDevices((prev) => prev.map((item) => (item.id === d.id ? updated : item)));
      flashNotice(`تم تحديث اسم الجهاز إلى "${updated.device_name}".`);
    } catch {
      setError('تعذر تعديل اسم الجهاز.');
    }
  };

  // ==================== AUDIT EXPORT ====================
  const handleExportAuditCsv = async () => {
    setAuditExporting(true);
    setError(null);
    try {
      const blob = await exportAuditLogsCsv(auditFilters);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      flashNotice('تم تصدير سجل الأنشطة بصيغة CSV.');
    } catch {
      setError('تعذر تصدير سجل الأنشطة.');
    } finally {
      setAuditExporting(false);
    }
  };

  const pendingDevicesCount = useMemo(
    () => devices.filter((d) => d.status === 'pending').length,
    [devices],
  );

  // Scroll smoothly to shift policy section when navigated with #shift-policy
  useEffect(() => {
    if (activeTab !== 'company' || companyLoading) return;
    if (location.hash === '#shift-policy') {
      const timer = window.setTimeout(() => {
        const el = document.getElementById('shift-policy');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          el.focus({ preventScroll: true });
        }
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [activeTab, companyLoading, location.hash]);

  const tabItems = useMemo(
    () => [
      { id: 'team' as SettingsTab, label: 'الفريق والصلاحيات', icon: Users },
      { id: 'domains' as SettingsTab, label: 'المجالات', icon: Shapes },
      { id: 'company' as SettingsTab, label: 'الشركة والدوام', icon: Building2 },
      { id: 'integrations' as SettingsTab, label: 'الربط والتكاملات', icon: Plug },
      { id: 'audit_log' as SettingsTab, label: 'سجل الأنشطة والأمان', icon: History },
      {
        id: 'devices' as SettingsTab,
        label: 'الأجهزة المعتمدة',
        icon: Laptop,
        badgeCount: pendingDevicesCount,
      },
    ],
    [pendingDevicesCount],
  );

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    // RTL visual order: ArrowLeft moves forward (next), ArrowRight moves backward (prev)
    if (e.key === 'ArrowLeft') nextIndex = (index + 1) % tabItems.length;
    else if (e.key === 'ArrowRight') nextIndex = (index - 1 + tabItems.length) % tabItems.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = tabItems.length - 1;

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = tabItems[nextIndex];
      setActiveTab(targetTab.id);
      tabButtonRefs.current[targetTab.id]?.focus();
    }
  };

  const selectedMemberSupervisor = useMemo(() => {
    if (!selectedMember) return null;
    if (selectedMember.supervisor?.name) return selectedMember.supervisor.name;
    if (selectedMember.supervisor_id) {
      return users.find((u) => u.id === selectedMember.supervisor_id)?.name || null;
    }
    return null;
  }, [selectedMember, users]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <header className="settings-page-header">
        <h1 className="settings-page-title">الإعدادات</h1>
      </header>

      {/* Underline Tabs */}
      <div className="settings-tabs-bar" role="tablist" aria-label="أقسام الإعدادات">
        {tabItems.map((tab, idx) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabButtonRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              className={`settings-tab ${isActive ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              <Icon size={16} className="settings-tab-icon" aria-hidden="true" />
              <span>{tab.label}</span>
              {tab.badgeCount && tab.badgeCount > 0 ? (
                <Badge tone="warning" dot={false}>
                  {tab.badgeCount}
                </Badge>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="settings-tab-content">
        {notice && (
          <Alert tone="positive" title="تم بنجاح">
            {notice}
          </Alert>
        )}
        {error && (
          <Alert tone="critical" title="تنبيه">
            {error}
          </Alert>
        )}

      {/* Tab Body */}
      {activeTab === 'team' && (
        <TeamTab
          users={users}
          loading={usersLoading}
          onSelectUser={setSelectedMember}
          onCreateUser={openCreateUser}
          onChangeRole={setRoleModalUser}
          onAssignSupervisor={setSupervisorModalUser}
          onOpenReassign={(sourceId) => {
            setReassignSourceId(sourceId);
            setReassignOpen(true);
          }}
          onResetPassword={(u) => {
            setResetModalUser(u);
            setNewPassword('');
          }}
          onToggleTestAccount={(u) => void handleToggleTestAccount(u)}
          onDeactivateOrActivateUser={handleDeactivateOrActivateUser}
          onOpenPermissionsMatrix={() => setPermissionsModalOpen(true)}
        />
      )}

      {activeTab === 'domains' && (
        <DomainsTab
          users={users}
          accounts={whatsappAccounts}
          onAddNumber={openAddWhatsApp}
          onEditNumber={(id) => {
            const account = whatsappAccounts.find((acc) => acc.id === id);
            if (account) openEditWhatsApp(account);
          }}
          onLinkNumber={(id) => setLinkingWaAccount(whatsappAccounts.find((acc) => acc.id === id) ?? null)}
          onNotice={flashNotice}
        />
      )}

      {activeTab === 'company' && (
        <CompanyTab
          tenant={tenant}
          form={companyForm}
          loading={companyLoading}
          saving={companySaving}
          onChange={setCompanyForm}
          onRefresh={() => void loadCompany()}
          logoSaving={logoSaving}
          onUploadLogo={(file) => {
            if (file.size > 2 * 1024 * 1024) setError('حجم الشعار يجب ألا يتجاوز 2 ميغابايت.');
            else void changeLogo(() => uploadTenantLogo(file), 'تم تغيير شعار الفاتورة.');
          }}
          onRemoveLogo={() => void changeLogo(removeTenantLogo, 'رجع شعار Hala إلى الفاتورة.')}
          onSave={() => void handleSaveCompany()}
        />
      )}

      {activeTab === 'integrations' && (
        <IntegrationsTab
          whatsappAccounts={whatsappAccounts}
          whatsappLoading={whatsappLoading}
          engineRunning={engineRunning}
          onLinkWhatsApp={setLinkingWaAccount}
          onUnlinkWhatsApp={handleUnlinkWhatsApp}
          onAddWhatsApp={() => openAddWhatsApp()}
          onEditWhatsApp={openEditWhatsApp}
          onSetDefaultWhatsApp={(acc) => void handleSetDefaultWhatsApp(acc)}
          onDeleteWhatsApp={handleDeleteWhatsApp}
        />
      )}

      {activeTab === 'audit_log' && (
        <AuditLogTab
          logs={auditLogs}
          meta={auditMeta}
          stats={auditStats}
          loading={auditLoading}
          exporting={auditExporting}
          users={users}
          filters={auditFilters}
          onFiltersChange={(patch) => setAuditFilters((prev) => ({ ...prev, ...patch }))}
          onResetFilters={() => setAuditFilters(DEFAULT_AUDIT_FILTERS)}
          onExportCsv={() => void handleExportAuditCsv()}
          onSelectLog={setSelectedAuditLog}
        />
      )}

      {activeTab === 'devices' && (
        <DevicesTab
          devices={devices}
          loading={devicesLoading}
          onApproveDevice={(d, isCompany) => void handleApproveDevice(d, isCompany)}
          onRejectDevice={handleRejectDevice}
          onRevokeDevice={handleRevokeDevice}
          onToggleCompanyDevice={(d) => void handleToggleCompanyDevice(d)}
          onRenameDevice={handleRenameDevice}
        />
      )}

      {/* ==================== MODALS ==================== */}
      <UserFormModal
        open={userModalOpen}
        editingUser={editingUser}
        form={userForm}
        onChange={setUserForm}
        supervisorOptions={supervisorOptions}
        accounts={whatsappAccounts}
        companyHours={companyHours}
        saving={userSaving}
        error={error}
        onClose={() => setUserModalOpen(false)}
        onSave={() => void handleSaveUser()}
      />

      <ResetPasswordModal
        user={resetModalUser}
        newPassword={newPassword}
        onPasswordChange={setNewPassword}
        saving={resetSaving}
        onClose={() => setResetModalUser(null)}
        onSave={() => void handleResetPassword()}
      />

      <PermissionsMatrixDrawer
        open={permissionsModalOpen}
        onClose={() => setPermissionsModalOpen(false)}
      />

      <MemberDetailsDrawer
        user={selectedMember}
        companyHours={companyHours}
        supervisorName={selectedMemberSupervisor}
        onClose={() => setSelectedMember(null)}
        onEditUser={openEditUser}
        onChangeRole={setRoleModalUser}
        onAssignSupervisor={setSupervisorModalUser}
        onOpenReassign={(sourceId) => {
          setReassignSourceId(sourceId);
          setReassignOpen(true);
        }}
        onResetPassword={(u) => {
          setResetModalUser(u);
          setNewPassword('');
        }}
        onToggleTestAccount={(u) => void handleToggleTestAccount(u)}
        onDeactivateOrActivateUser={handleDeactivateOrActivateUser}
        onDeleteUser={handleDeleteUser}
      />

      <ChangeRoleModal
        user={roleModalUser}
        saving={roleModalSaving}
        onClose={() => setRoleModalUser(null)}
        onSave={handleSaveRole}
      />

      <AssignSupervisorModal
        user={supervisorModalUser}
        supervisorOptions={supervisorOptions}
        saving={supervisorModalSaving}
        onClose={() => setSupervisorModalUser(null)}
        onSave={handleSaveSupervisor}
      />

      <ReassignDataModal
        open={reassignOpen}
        initialSourceUserId={reassignSourceId}
        users={users}
        onClose={() => setReassignOpen(false)}
        onSuccess={(msg) => flashNotice(msg)}
      />

      <WhatsAppAccountModal
        open={waModalOpen}
        account={editingWaAccount}
        initialDomainId={newWaDomainId}
        accounts={whatsappAccounts}
        saving={waSaving}
        saveError={error}
        onClose={() => setWaModalOpen(false)}
        onSave={handleSaveWhatsApp}
      />

      <WhatsAppLinkModal
        account={linkingWaAccount}
        onClose={() => {
          setLinkingWaAccount(null);
          void refreshWhatsApp().catch(() => undefined);
        }}
      />

      <AuditDetailDrawer log={selectedAuditLog} onClose={() => setSelectedAuditLog(null)} />

      <ConfirmActionModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmText={confirmState?.confirmText}
        destructive={confirmState?.destructive}
        loading={confirmLoading}
        onConfirm={runConfirmAction}
        onClose={() => setConfirmState(null)}
      />
      </div>
    </div>
  );
}
