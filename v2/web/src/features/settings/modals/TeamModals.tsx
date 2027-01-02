import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Edit3,
  FlaskConical,
  KeyRound,
  ShieldBan,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
  XCircle,
} from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import type { UserDomainAccess } from '../../../core/api/domains.api';
import type { WhatsAppAccountItem } from '../../../core/api/settings.api';
import {
  getUserWorkloadStats,
  reassignUserData,
  type ReassignDataDto,
  type TeamUser,
  type UserWorkloadStats,
  type WorkingHours,
} from '../../../core/api/users.api';
import { formatArabicDate, formatArabicDateTime } from '../../../core/utils/format';
import { formatPresenceLabel } from '../../../core/utils/presence';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Checkbox,
  Drawer,
  Modal,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TextField,
} from '../../../ui';
import {
  INITIAL_PERMISSION_FEATURES,
  ROLE_LABELS,
  ROLE_OPTIONS,
  WORK_DAYS,
  type PermissionFeatureRow,
} from '../settings.constants';
import { WorkDaysPicker } from '../WorkDaysPicker';
import { UserDomains } from '../../domains/UserDomains';

const describeHours = ({ work_days, start_time, end_time }: WorkingHours) =>
  `${WORK_DAYS.filter(({ key }) => work_days.includes(key)).map(({ label }) => label).join('، ')}، من ${start_time} إلى ${end_time}`;

export interface UserFormState {
  name: string;
  email: string;
  password: string;
  phone: string;
  role: string;
  supervisor_id: string;
  is_test_account: boolean;
  /** null for the hours of the company. */
  working_hours: WorkingHours | null;
  /** null until the user's domains are loaded, so that they are not saved as empty. */
  domains: UserDomainAccess[] | null;
}

export function UserFormModal({
  open,
  editingUser,
  form,
  onChange,
  supervisorOptions,
  accounts,
  companyHours,
  saving,
  error,
  onClose,
  onSave,
}: {
  open: boolean;
  editingUser: TeamUser | null;
  form: UserFormState;
  onChange: (updater: (prev: UserFormState) => UserFormState) => void;
  supervisorOptions: Array<{ value: string; label: string }>;
  accounts: WhatsAppAccountItem[];
  companyHours: WorkingHours;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingUser ? 'تعديل بيانات العضو' : 'إضافة عضو جديد'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={saving} onClick={onSave}>
            {editingUser ? 'حفظ التعديلات' : 'إضافة العضو'}
          </Button>
        </>
      }
    >
      <div className="settings-modal-stack">
        {error && <Alert tone="critical">{error}</Alert>}
        <TextField
          label="الاسم الكامل"
          value={form.name}
          onChange={(e) => onChange((p) => ({ ...p, name: e.target.value }))}
          placeholder="مثال: أحمد محمد"
        />
        <TextField
          label="البريد الإلكتروني"
          type="email"
          dir="ltr"
          value={form.email}
          onChange={(e) => onChange((p) => ({ ...p, email: e.target.value }))}
          placeholder="name@company.com"
        />
        {!editingUser && (
          <TextField
            label="كلمة المرور"
            type="password"
            dir="ltr"
            value={form.password}
            onChange={(e) => onChange((p) => ({ ...p, password: e.target.value }))}
            placeholder="6 أحرف على الأقل"
          />
        )}
        <TextField
          label="رقم الهاتف (اختياري)"
          dir="ltr"
          value={form.phone}
          onChange={(e) => onChange((p) => ({ ...p, phone: e.target.value }))}
          placeholder="+1..."
        />
        <Select
          label="الدور الوظيفي"
          value={form.role}
          onChange={(val) => onChange((p) => ({ ...p, role: val }))}
          options={ROLE_OPTIONS}
        />
        {form.role === 'sales_rep' && (
          <Select
            label="المشرف المباشر"
            value={form.supervisor_id}
            onChange={(val) => onChange((p) => ({ ...p, supervisor_id: val }))}
            options={supervisorOptions}
          />
        )}
        <div className="settings-modal-stack" style={{ gap: 8 }} role="group" aria-label="المجالات والأرقام">
          <span className="domain-row-title">المجالات والأرقام</span>
          {form.role === 'admin' ? (
            <span className="domain-muted">مدير النظام يصل إلى كل المجالات والأرقام.</span>
          ) : form.domains ? (
            <UserDomains
              accounts={accounts}
              value={form.domains}
              onChange={(domains) => onChange((p) => ({ ...p, domains }))}
            />
          ) : (
            <span className="domain-muted">جاري تحميل مجالات المستخدم...</span>
          )}
        </div>
        {form.role !== 'admin' && (
          <div className="settings-modal-stack" style={{ gap: 8 }} role="group" aria-label="الدوام">
            <span className="domain-row-title">الدوام</span>
            <label className="settings-inline-checkbox">
              <Checkbox
                checked={form.working_hours !== null}
                onChange={(checked) => onChange((p) => ({ ...p, working_hours: checked ? companyHours : null }))}
                ariaLabel="دوام خاص بهذا الموظف"
              />
              <span>دوام خاص بهذا الموظف</span>
            </label>
            {form.working_hours ? (
              <>
                <WorkDaysPicker
                  value={form.working_hours.work_days}
                  onChange={(work_days) => onChange((p) => ({ ...p, working_hours: p.working_hours && { ...p.working_hours, work_days } }))}
                />
                <div className="task-form-row">
                  {(['start_time', 'end_time'] as const).map((name) => (
                    <TextField
                      key={name}
                      label={name === 'start_time' ? 'من الساعة' : 'إلى الساعة'}
                      type="time"
                      dir="ltr"
                      value={form.working_hours![name]}
                      onChange={(e) => onChange((p) => ({ ...p, working_hours: p.working_hours && { ...p.working_hours, [name]: e.target.value } }))}
                    />
                  ))}
                </div>
                <span className="domain-muted">
                  {form.working_hours.end_time < form.working_hours.start_time && 'ينتهي في اليوم التالي. '}
                  يسري على الحضور والتأخير وتنبيه الانقطاع من الآن. الأيام السابقة لا تتغير.
                </span>
              </>
            ) : (
              <span className="domain-muted">{describeHours(companyHours)} (دوام الشركة)</span>
            )}
          </div>
        )}
        <label className="settings-inline-checkbox">
          <Checkbox
            checked={form.is_test_account}
            onChange={(checked) => onChange((p) => ({ ...p, is_test_account: checked }))}
            ariaLabel="حساب تجريبي"
          />
          <span>حساب تجريبي (يُستبعد من تقارير الحضور والأداء عند تفعيل الفلتر)</span>
        </label>
      </div>
    </Modal>
  );
}

export function ChangeRoleModal({
  user,
  saving,
  onClose,
  onSave,
}: {
  user: TeamUser | null;
  saving: boolean;
  onClose: () => void;
  onSave: (user: TeamUser, newRole: string) => Promise<void>;
}) {
  const [role, setRole] = useState('sales_rep');

  useEffect(() => {
    if (user) setRole(user.role);
  }, [user]);

  return (
    <Modal
      open={Boolean(user)}
      onClose={saving ? () => {} : onClose}
      title="تعديل الدور الوظيفي"
      subtitle={user ? `${user.name} (${user.email})` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            loading={saving}
            onClick={() => user && void onSave(user, role)}
          >
            حفظ الدور
          </Button>
        </>
      }
    >
      <Select
        label="الدور الوظيفي الجديد"
        value={role}
        onChange={setRole}
        options={ROLE_OPTIONS}
      />
    </Modal>
  );
}

export function AssignSupervisorModal({
  user,
  supervisorOptions,
  saving,
  onClose,
  onSave,
}: {
  user: TeamUser | null;
  supervisorOptions: Array<{ value: string; label: string }>;
  saving: boolean;
  onClose: () => void;
  onSave: (user: TeamUser, supervisorId: string | null) => Promise<void>;
}) {
  const [supervisorId, setSupervisorId] = useState('');

  useEffect(() => {
    if (user) setSupervisorId(user.supervisor_id || '');
  }, [user]);

  const filteredOptions = useMemo(
    () => supervisorOptions.filter((opt) => !user || opt.value !== user.id),
    [supervisorOptions, user],
  );

  return (
    <Modal
      open={Boolean(user)}
      onClose={saving ? () => {} : onClose}
      title="تعيين المشرف المباشر"
      subtitle={user ? `${user.name} (${user.email})` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            loading={saving}
            onClick={() => user && void onSave(user, supervisorId || null)}
          >
            حفظ المشرف
          </Button>
        </>
      }
    >
      <Select
        label="المشرف المباشر"
        value={supervisorId}
        onChange={setSupervisorId}
        options={filteredOptions}
        searchable={filteredOptions.length > 6}
      />
    </Modal>
  );
}

export function ResetPasswordModal({
  user,
  newPassword,
  onPasswordChange,
  saving,
  onClose,
  onSave,
}: {
  user: TeamUser | null;
  newPassword: string;
  onPasswordChange: (val: string) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      title="إعادة تعيين كلمة المرور"
      subtitle={user ? `للموظف: ${user.name}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={saving} onClick={onSave}>
            تحديث كلمة المرور
          </Button>
        </>
      }
    >
      <TextField
        label="كلمة المرور الجديدة"
        type="password"
        dir="ltr"
        value={newPassword}
        onChange={(e) => onPasswordChange(e.target.value)}
        placeholder="6 أحرف على الأقل"
      />
    </Modal>
  );
}

export function MemberDetailsDrawer({
  user,
  companyHours,
  supervisorName,
  onClose,
  onEditUser,
  onChangeRole,
  onAssignSupervisor,
  onOpenReassign,
  onResetPassword,
  onToggleTestAccount,
  onDeactivateOrActivateUser,
  onDeleteUser,
}: {
  user: TeamUser | null;
  companyHours: WorkingHours;
  supervisorName: string | null;
  onClose: () => void;
  onEditUser: (u: TeamUser) => void;
  onChangeRole: (u: TeamUser) => void;
  onAssignSupervisor: (u: TeamUser) => void;
  onOpenReassign: (userId: string) => void;
  onResetPassword: (u: TeamUser) => void;
  onToggleTestAccount: (u: TeamUser) => void;
  onDeactivateOrActivateUser: (u: TeamUser) => void;
  onDeleteUser: (u: TeamUser) => void;
}) {
  if (!user) return null;

  return (
    <Drawer
      open={Boolean(user)}
      onClose={onClose}
      title="تفاصيل العضو"
      subtitle={ROLE_LABELS[user.role] || user.role}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 8 }}>
          <Button
            variant="destructive"
            size="sm"
            icon={<Trash2 size={14} />}
            onClick={() => {
              onClose();
              onDeleteUser(user);
            }}
          >
            حذف العضو
          </Button>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="secondary" size="sm" onClick={onClose}>
              إغلاق
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Edit3 size={14} />}
              onClick={() => {
                onClose();
                onEditUser(user);
              }}
            >
              تعديل البيانات
            </Button>
          </div>
        </div>
      }
    >
      <div className="settings-stack-lg">
        <div className="settings-member-drawer-head">
          <Avatar name={user.name} src={user.avatar_url} size="md" colorful />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 16, color: 'var(--stripe-ink)' }}>{user.name}</strong>
              {user.is_test_account && <span className="settings-test-flag">تجريبي</span>}
              {!user.is_active && (
                <Badge tone="critical" dot={false}>
                  موقوف
                </Badge>
              )}
            </div>
            <div style={{ fontSize: 13, color: 'var(--stripe-ink-muted)', marginTop: 2 }} dir="ltr">
              {user.email}
            </div>
          </div>
        </div>

        <div className="settings-audit-meta-grid">
          <div>
            <span className="settings-meta-k">الدور الوظيفي</span>
            <span className="settings-meta-v">{ROLE_LABELS[user.role] || user.role}</span>
          </div>
          <div>
            <span className="settings-meta-k">المشرف المباشر</span>
            <span className="settings-meta-v">{supervisorName || 'غير محدد'}</span>
          </div>
          <div>
            <span className="settings-meta-k">رقم الهاتف</span>
            <span className="settings-meta-v" dir="ltr">
              {user.phone || '—'}
            </span>
          </div>
          <div>
            <span className="settings-meta-k">حالة الاتصال</span>
            <span className="settings-meta-v">
              {user.is_online
                ? formatPresenceLabel(user).text
                : user.last_seen_at
                  ? formatArabicDateTime(user.last_seen_at)
                  : 'لم يسجل دخولاً بعد'}
            </span>
          </div>
          {user.role !== 'admin' && (
            <div>
              <span className="settings-meta-k">الدوام</span>
              <span className="settings-meta-v">
                {describeHours(user.working_hours ?? companyHours)}{!user.working_hours && ' (دوام الشركة)'}
              </span>
            </div>
          )}
          {user.created_at && (
            <div>
              <span className="settings-meta-k">تاريخ الإضافة</span>
              <span className="settings-meta-v">{formatArabicDate(user.created_at)}</span>
            </div>
          )}
        </div>

        <div className="settings-drawer-actions-list">
          <button
            type="button"
            className="settings-drawer-action-item"
            onClick={() => {
              onClose();
              onChangeRole(user);
            }}
          >
            <UserCog size={15} />
            <span>تعديل الدور</span>
          </button>
          <button
            type="button"
            className="settings-drawer-action-item"
            onClick={() => {
              onClose();
              onAssignSupervisor(user);
            }}
          >
            <UserCheck size={15} />
            <span>تعيين المشرف</span>
          </button>
          <button
            type="button"
            className="settings-drawer-action-item"
            onClick={() => {
              onClose();
              onOpenReassign(user.id);
            }}
          >
            <ArrowLeftRight size={15} />
            <span>نقل بيانات العضو</span>
          </button>
          <button
            type="button"
            className="settings-drawer-action-item"
            onClick={() => {
              onClose();
              onResetPassword(user);
            }}
          >
            <KeyRound size={15} />
            <span>إعادة تعيين كلمة المرور</span>
          </button>
          <button
            type="button"
            className="settings-drawer-action-item"
            onClick={() => void onToggleTestAccount(user)}
          >
            <FlaskConical size={15} />
            <span>
              {user.is_test_account ? 'إزالة علامة حساب تجريبي' : 'تعليم كحساب تجريبي'}
            </span>
          </button>
          <button
            type="button"
            className={`settings-drawer-action-item ${user.is_active ? 'is-danger' : ''}`}
            onClick={() => {
              onClose();
              onDeactivateOrActivateUser(user);
            }}
          >
            {user.is_active ? <ShieldBan size={15} /> : <ShieldCheck size={15} />}
            <span>{user.is_active ? 'إيقاف العضو' : 'تفعيل العضو'}</span>
          </button>
        </div>
      </div>
    </Drawer>
  );
}

export function PermissionsMatrixDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [features, setFeatures] = useState<PermissionFeatureRow[]>(INITIAL_PERMISSION_FEATURES);

  const toggleRolePerm = (
    key: string,
    roleKey: 'supervisorAllowed' | 'salesAllowed' | 'supportAllowed',
  ) => {
    setFeatures((prev) =>
      prev.map((f) => (f.key === key ? { ...f, [roleKey]: !f[roleKey] } : f)),
    );
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="مصفوفة الصلاحيات المطبقة في النظام"
      subtitle="استعراض الصلاحيات التفصيلية الممنوحة لكل دور وظيفي ضمن المنشأة"
      footer={
        <Button variant="primary" onClick={onClose}>
          إغلاق
        </Button>
      }
    >
      <div className="settings-matrix-wrap">
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>الميزة / الصلاحية</TableHeaderCell>
              <TableHeaderCell align="center">مدير</TableHeaderCell>
              <TableHeaderCell align="center">مشرف</TableHeaderCell>
              <TableHeaderCell align="center">مبيعات</TableHeaderCell>
              <TableHeaderCell align="center">دعم فني</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {features.map((feat) => (
              <TableRow key={feat.key}>
                <TableCell>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{feat.nameAr}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--stripe-ink-muted)' }}>
                    {feat.categoryAr}
                  </div>
                </TableCell>
                <TableCell align="center">
                  <span title="صلاحيات مدير النظام مثبتة">
                    <CheckCircle2 size={17} style={{ color: 'var(--stripe-positive-dot)' }} />
                  </span>
                </TableCell>
                {(['supervisorAllowed', 'salesAllowed', 'supportAllowed'] as const).map(
                  (colKey) => (
                    <TableCell key={colKey} align="center">
                      <button
                        type="button"
                        className="settings-perm-toggle"
                        onClick={() => toggleRolePerm(feat.key, colKey)}
                        aria-label={`تبديل ${feat.nameAr}`}
                      >
                        {feat[colKey] ? (
                          <CheckCircle2 size={17} style={{ color: 'var(--stripe-positive-dot)' }} />
                        ) : (
                          <XCircle size={17} style={{ color: 'var(--stripe-keyline-strong)' }} />
                        )}
                      </button>
                    </TableCell>
                  ),
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Drawer>
  );
}

export function ReassignDataModal({
  open,
  initialSourceUserId,
  users,
  onClose,
  onSuccess,
}: {
  open: boolean;
  initialSourceUserId?: string;
  users: TeamUser[];
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const [fromUserId, setFromUserId] = useState('');
  const [toUserId, setToUserId] = useState('');
  const [reassignLeads, setReassignLeads] = useState(true);
  const [leadsScope, setLeadsScope] = useState<'open_only' | 'all'>('open_only');
  const [reassignOrders, setReassignOrders] = useState(true);
  const [ordersScope, setOrdersScope] = useState<'active_only' | 'all'>('active_only');

  const [workload, setWorkload] = useState<UserWorkloadStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFromUserId(initialSourceUserId || '');
    setToUserId('');
    setReassignLeads(true);
    setLeadsScope('open_only');
    setReassignOrders(true);
    setOrdersScope('active_only');
    setWorkload(null);
    setError(null);
  }, [open, initialSourceUserId]);

  useEffect(() => {
    if (!open || !fromUserId) {
      setWorkload(null);
      return;
    }
    let cancelled = false;
    setLoadingStats(true);
    getUserWorkloadStats(fromUserId)
      .then((stats) => {
        if (!cancelled) setWorkload(stats);
      })
      .catch(() => {
        if (!cancelled) setWorkload(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingStats(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, fromUserId]);

  const sourceOptions = useMemo(
    () => [
      { value: '', label: 'اختر العضو المصدر...' },
      ...users.map((u) => ({ value: u.id, label: `${u.name} (${u.email})` })),
    ],
    [users],
  );

  const targetOptions = useMemo(
    () => [
      { value: '', label: 'اختر العضو المستلم...' },
      ...users
        .filter((u) => u.id !== fromUserId)
        .map((u) => ({ value: u.id, label: `${u.name} (${u.email})` })),
    ],
    [users, fromUserId],
  );

  const handleSubmit = async () => {
    setError(null);
    if (!fromUserId || !toUserId) {
      setError('يرجى تحديد العضو المصدر والعضو المستلم.');
      return;
    }
    if (fromUserId === toUserId) {
      setError('لا يمكن نقل البيانات لنفس العضو.');
      return;
    }
    if (!reassignLeads && !reassignOrders) {
      setError('يرجى تحديد عنصر واحد على الأقل للنقل.');
      return;
    }

    setSubmitting(true);
    try {
      const dto: ReassignDataDto = {
        from_user_id: fromUserId,
        to_user_id: toUserId,
        reassign_leads: reassignLeads,
        leads_scope: leadsScope,
        reassign_orders: reassignOrders,
        orders_scope: ordersScope,
      };
      const res = await reassignUserData(dto);
      onSuccess(res.message || 'تم نقل بيانات العضو بنجاح وإشعار العضو المستلم.');
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ نقل البيانات، حاول مرة أخرى.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={submitting ? () => {} : onClose}
      title="نقل بيانات عضو"
      subtitle="نقل العملاء المحتملين والطلبات من عضو إلى آخر بأمان"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            icon={<ArrowLeftRight size={14} />}
            loading={submitting}
            onClick={handleSubmit}
          >
            تنفيذ نقل البيانات
          </Button>
        </>
      }
    >
      <div className="settings-modal-stack">
        {error && <Alert tone="critical">{error}</Alert>}

        <Select
          label="من العضو (المصدر)"
          value={fromUserId}
          onChange={setFromUserId}
          options={sourceOptions}
          searchable={users.length > 6}
        />

        {fromUserId && (
          <div className="settings-workload-box">
            {loadingStats ? (
              <span style={{ fontSize: 12.5, color: 'var(--stripe-ink-muted)' }}>
                جاري حساب عهدة العضو...
              </span>
            ) : workload ? (
              <div className="settings-workload-badges">
                <Badge tone="info" dot={false}>
                  العملاء المفتوحون: {workload.open_leads} / {workload.total_leads}
                </Badge>
                <Badge tone="positive" dot={false}>
                  الطلبات الجارية: {workload.active_orders} / {workload.total_orders}
                </Badge>
              </div>
            ) : null}
          </div>
        )}

        <Select
          label="إلى العضو (المستلم الجديد)"
          value={toUserId}
          onChange={setToUserId}
          options={targetOptions}
          searchable={users.length > 6}
        />

        <div className="settings-reassign-group">
          <label className="settings-inline-checkbox">
            <Checkbox
              checked={reassignLeads}
              onChange={setReassignLeads}
              ariaLabel="نقل العملاء المحتملين"
            />
            <span>نقل العملاء المحتملين (Leads)</span>
          </label>
          {reassignLeads && (
            <Select
              value={leadsScope}
              onChange={(v) => setLeadsScope(v as 'open_only' | 'all')}
              options={[
                { value: 'open_only', label: 'العملاء المفتوحون فقط (غير المحولين/المغلقين)' },
                { value: 'all', label: 'كافة العملاء المحتملين المسندين' },
              ]}
            />
          )}
        </div>

        <div className="settings-reassign-group">
          <label className="settings-inline-checkbox">
            <Checkbox
              checked={reassignOrders}
              onChange={setReassignOrders}
              ariaLabel="نقل الطلبات"
            />
            <span>نقل الطلبات (Orders)</span>
          </label>
          {reassignOrders && (
            <Select
              value={ordersScope}
              onChange={(v) => setOrdersScope(v as 'active_only' | 'all')}
              options={[
                { value: 'active_only', label: 'الطلبات الجارية فقط' },
                { value: 'all', label: 'كافة الطلبات المسندة' },
              ]}
            />
          )}
        </div>

      </div>
    </Modal>
  );
}
