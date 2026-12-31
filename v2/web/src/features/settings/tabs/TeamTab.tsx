import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  FlaskConical,
  KeyRound,
  MoreHorizontal,
  Plus,
  ShieldBan,
  ShieldCheck,
  UserCheck,
  UserCog,
} from 'lucide-react';
import type { TeamUser } from '../../../core/api/users.api';
import { useDomains } from '../../../core/context/DomainContext';
import {
  formatArabicDateTime,
  normalizeSearchText,
} from '../../../core/utils/format';
import { formatPresenceLabel } from '../../../core/utils/presence';
import {
  ActionMenu,
  Avatar,
  Badge,
  Button,
  PageModule,
  SearchField,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../ui';
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from '../settings.constants';

export interface TeamTabProps {
  users: TeamUser[];
  loading: boolean;
  onSelectUser: (user: TeamUser) => void;
  onCreateUser: () => void;
  onChangeRole: (user: TeamUser) => void;
  onAssignSupervisor: (user: TeamUser) => void;
  onOpenReassign: (sourceUserId?: string) => void;
  onResetPassword: (user: TeamUser) => void;
  onToggleTestAccount: (user: TeamUser) => void;
  onDeactivateOrActivateUser: (user: TeamUser) => void;
  onOpenPermissionsMatrix: () => void;
}

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'كل الحالات' },
  { value: 'active', label: 'نشط' },
  { value: 'inactive', label: 'موقوف' },
  { value: 'online', label: 'متصل الآن' },
  { value: 'offline', label: 'غير متصل' },
];
type StatusFilter = 'all' | 'active' | 'inactive' | 'online' | 'offline';

const arPluralRules = new Intl.PluralRules('ar');

function formatTeamMemberCount(total: number): string {
  const n = Math.max(0, Math.floor(total));
  if (n === 0) return '0 عضو';
  if (n === 1) return 'عضو واحد';
  if (n === 2) return 'عضوان';
  const rule = arPluralRules.select(n);
  if (rule === 'few') return `${n} أعضاء`;
  if (rule === 'many') return `${n} عضواً`;
  return `${n} عضو`;
}

export function TeamTab({
  users,
  loading,
  onSelectUser,
  onCreateUser,
  onChangeRole,
  onAssignSupervisor,
  onOpenReassign,
  onResetPassword,
  onToggleTestAccount,
  onDeactivateOrActivateUser,
  onOpenPermissionsMatrix,
}: TeamTabProps) {
  const { namesOfUser } = useDomains();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [roleFilter, setRoleFilter] = useState('all');

  const roleCounts = useMemo(() => {
    const map: Record<string, number> = {
      admin: 0,
      sales_supervisor: 0,
      sales_rep: 0,
      tech_support: 0,
    };
    let active = 0;
    for (const u of users) {
      if (u.is_active) active++;
      if (u.role in map) map[u.role]++;
    }
    return { map, active };
  }, [users]);

  const hasAnySupervisor = useMemo(
    () => users.some((u) => Boolean(u.supervisor_id || u.supervisor)),
    [users],
  );

  const supervisorNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of users) m.set(u.id, u.name);
    return m;
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = normalizeSearchText(search);
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter === 'active' && !u.is_active) return false;
      if (statusFilter === 'inactive' && u.is_active) return false;
      if (statusFilter === 'online' && !u.is_online) return false;
      if (statusFilter === 'offline' && (u.is_online || !u.is_active)) return false;
      if (!q) return true;
      return (
        normalizeSearchText(u.name).includes(q) ||
        normalizeSearchText(u.email).includes(q) ||
        normalizeSearchText(ROLE_LABELS[u.role] || u.role).includes(q)
      );
    });
  }, [users, search, statusFilter, roleFilter]);

  const inactiveExists = roleCounts.active < users.length;
  const memberCount = inactiveExists
    ? `${formatTeamMemberCount(users.length)} (${roleCounts.active} نشط)`
    : formatTeamMemberCount(users.length);
  const headerSubtitle = `${memberCount} · المتصلون الآن: ${users.filter((u) => u.is_online).length}`;

  return (
    <PageModule
      title="أعضاء الفريق"
      subtitle={headerSubtitle}
      noPadding
      headerAction={
        <div className="settings-team-toolbar">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="بحث بالاسم أو البريد..."
            ariaLabel="بحث في الفريق"
            className="settings-team-search"
          />
          <div className="settings-team-status-select">
            <Select
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as StatusFilter)}
              options={STATUS_FILTER_OPTIONS}
              ariaLabel="تصفية حسب حالة الحساب أو الاتصال"
            />
          </div>
          <Button
            variant="primary"
            icon={<Plus size={15} />}
            onClick={onCreateUser}
            style={{ height: 40, paddingInline: '14px', fontSize: 13.5 }}
          >
            عضو جديد
          </Button>
        </div>
      }
    >
      {/* Role Filter Chips Row + Permissions Matrix Link */}
      <div className="settings-role-chips-bar">
        <div className="settings-role-chips-group" role="tablist" aria-label="تصفية حسب الدور">
          <button
            type="button"
            role="tab"
            aria-selected={roleFilter === 'all'}
            className={`settings-role-chip ${roleFilter === 'all' ? 'active' : ''}`}
            onClick={() => setRoleFilter('all')}
          >
            <span>الكل</span>
            <span className="settings-role-chip-count tabular-nums">{users.length}</span>
          </button>

          {ROLE_DESCRIPTIONS.map((role) => {
            const count = roleCounts.map[role.id] ?? 0;
            const isActive = roleFilter === role.id;
            return (
              <button
                key={role.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                title={role.description}
                className={`settings-role-chip ${isActive ? 'active' : ''} ${count === 0 ? 'is-zero' : ''}`}
                onClick={() => setRoleFilter(role.id)}
              >
                <span>{role.title}</span>
                <span className="settings-role-chip-count tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="settings-matrix-link"
          onClick={onOpenPermissionsMatrix}
        >
          عرض مصفوفة الصلاحيات
        </button>
      </div>

      {filteredUsers.length === 0 ? (
        <div className="empty-box">
          {loading ? 'جاري تحميل الفريق...' : 'لا يوجد أعضاء مطابقون لخيارات البحث'}
        </div>
      ) : (
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>العضو</TableHeaderCell>
              <TableHeaderCell>الدور الوظيفي</TableHeaderCell>
              <TableHeaderCell>المجالات</TableHeaderCell>
              {hasAnySupervisor && <TableHeaderCell>المشرف المباشر</TableHeaderCell>}
              <TableHeaderCell>الحضور والاتصال</TableHeaderCell>
              <TableHeaderCell>الحالة</TableHeaderCell>
              <TableHeaderCell style={{ width: 56 }} aria-label="الإجراءات" />
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredUsers.map((u) => {
              const supervisorLabel =
                u.supervisor?.name ||
                (u.supervisor_id ? supervisorNameMap.get(u.supervisor_id) : null) ||
                '—';
              const presence = formatPresenceLabel(u);
              const isInvited = u.status === 'invited';

              return (
                <TableRow
                  key={u.id}
                  clickable
                  className="settings-team-row"
                  onClick={() => onSelectUser(u)}
                >
                  <TableCell>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Avatar name={u.name} src={u.avatar_url} size="sm" colorful />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                            {u.name}
                          </span>
                          {u.is_test_account && (
                            <span className="settings-test-flag">تجريبي</span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--stripe-ink-muted)' }} dir="ltr">
                          {u.email}
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <span
                      className={`settings-role-pill ${u.role === 'admin' ? 'is-admin' : ''}`}
                    >
                      {ROLE_LABELS[u.role] || u.role}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span style={{ color: 'var(--stripe-ink-secondary)', fontSize: 13 }}>
                      {u.role === 'admin' ? 'كل المجالات' : namesOfUser(u.id).join('، ') || 'بلا مجال'}
                    </span>
                  </TableCell>
                  {hasAnySupervisor && (
                    <TableCell>
                      <span style={{ color: 'var(--stripe-ink-secondary)', fontSize: 13 }}>
                        {supervisorLabel}
                      </span>
                    </TableCell>
                  )}
                  <TableCell>
                    <span
                      className="settings-presence-cell"
                      title={u.last_seen_at ? `آخر ظهور ${formatArabicDateTime(u.last_seen_at)}` : undefined}
                    >
                      <span
                        className={`settings-presence-dot ${presence.isIdle ? 'idle' : presence.isOnline ? 'online' : 'offline'}`}
                        aria-hidden="true"
                      />
                      <span
                        style={{
                          fontSize: 12.5,
                          color: presence.isOnline
                            ? 'var(--stripe-ink)'
                            : 'var(--stripe-ink-muted)',
                          fontWeight: presence.isOnline ? 500 : 400,
                        }}
                      >
                        {presence.text}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    {!u.is_active ? (
                      <Badge tone="critical" dot={false}>
                        موقوف
                      </Badge>
                    ) : isInvited ? (
                      <Badge tone="warning" dot={false}>
                        مدعو ولم يقبل
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell align="end">
                    <ActionMenu
                      iconOnly
                      variant="ghost"
                      size="sm"
                      icon={<MoreHorizontal size={16} />}
                      triggerClassName="settings-row-kebab-btn"
                      ariaLabel="إجراءات"
                      items={[
                        {
                          id: 'change-role',
                          label: 'تعديل الدور',
                          icon: <UserCog size={14} />,
                          onSelect: () => onChangeRole(u),
                        },
                        {
                          id: 'assign-supervisor',
                          label: 'تعيين المشرف',
                          icon: <UserCheck size={14} />,
                          onSelect: () => onAssignSupervisor(u),
                        },
                        {
                          id: 'reassign-data',
                          label: 'نقل بيانات العضو',
                          icon: <ArrowLeftRight size={14} />,
                          onSelect: () => onOpenReassign(u.id),
                        },
                        {
                          id: 'reset-pass',
                          label: 'إعادة تعيين كلمة المرور',
                          icon: <KeyRound size={14} />,
                          onSelect: () => onResetPassword(u),
                        },
                        {
                          id: 'toggle-test',
                          label: u.is_test_account
                            ? 'إزالة علامة حساب تجريبي'
                            : 'تعليم كحساب تجريبي',
                          icon: <FlaskConical size={14} />,
                          onSelect: () => onToggleTestAccount(u),
                        },
                        {
                          id: 'toggle-status',
                          label: u.is_active ? 'إيقاف العضو' : 'تفعيل العضو',
                          icon: u.is_active ? (
                            <ShieldBan size={14} />
                          ) : (
                            <ShieldCheck size={14} />
                          ),
                          danger: u.is_active,
                          onSelect: () => onDeactivateOrActivateUser(u),
                        },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </PageModule>
  );
}
