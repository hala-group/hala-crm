import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { apiErrorMessage } from '../../core/api/client';
import { deleteTask, getTasks, updateTask, type Task, type TaskStatus, type TaskView } from '../../core/api/tasks.api';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useAuth } from '../../core/context/AuthContext';
import { formatArabicDateTime } from '../../core/utils/format';
import { isAdminRole, isSupervisorRole } from '../../core/utils/permissions';
import { colorHex, dayLabel, TASK_GROUPS, taskGroup, TASKS_CHANGED_EVENT, timeLabel } from '../../core/utils/tasks';
import { GoogleCalendarCard } from '../../layout/components/GoogleCalendarCard';
import { Alert, Badge, Button, Checkbox, PageModule } from '../../ui';
import { ConfirmActionModal } from '../settings/modals/ConfirmActionModal';
import { TaskModal } from './TaskModal';

/** Changes made in Google Calendar appear by themselves. */
const REFRESH_MS = 20_000;

/** The tasks of the signed-in user, and those that a manager gave to others. */
export function TasksPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<TaskView>('mine');
  const [status, setStatus] = useState<TaskStatus>('open');
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [error, setError] = useState('');
  const [edited, setEdited] = useState<Task | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const userId = user?.id ?? '';
  const isManager = isAdminRole(user?.role) || isSupervisorRole(user?.role);

  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const next = await getTasks(view, status);
      if (current !== request.current) return;
      setTasks(next);
      setError('');
    } catch (err) {
      if (current === request.current) setError(apiErrorMessage(err, 'تعذر تحميل المهام. تحقق من الاتصال ثم حاول مرة أخرى.'));
    }
  }, [view, status]);

  useEffect(() => {
    setTasks(null);
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (isManager) getUsers().then(setUsers).catch(() => setUsers([]));
  }, [isManager]);
  useEffect(() => {
    if (params.get('action') !== 'new') return;
    setAdding(true);
    setParams({}, { replace: true });
  }, [params, setParams]);

  const staff = useMemo(
    () => users.filter(({ id, is_active }) => is_active !== false && id !== userId).map(({ id, name }) => ({ id, name })),
    [users, userId],
  );
  const groups = useMemo(() => {
    if (status === 'done') return [{ id: 'done', label: '', tasks: tasks ?? [] }];
    const now = new Date();
    return TASK_GROUPS.map((group) => ({ ...group, tasks: (tasks ?? []).filter((task) => taskGroup(task, now) === group.id) }))
      .filter((group) => group.tasks.length > 0);
  }, [tasks, status]);

  const changed = async () => {
    window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
    await load();
  };
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      await changed();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ العملية. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  return (
    <div className="directory-page">
      <div className="dash-header">
        <h2 className="dash-title">المهام</h2>
        <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setAdding(true)}>مهمة جديدة</Button>
      </div>
      <div className="directory-toolbar">
        {isManager && (
          <div className="segmented-tabs" role="group" aria-label="أصحاب المهام">
            {([['mine', 'مهامي'], ['given', 'أسندتها لغيري']] as const).map(([value, label]) => (
              <button key={value} type="button" className={`segmented-tab ${view === value ? 'active' : ''}`} aria-pressed={view === value} onClick={() => setView(value)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="segmented-tabs" role="group" aria-label="حالة المهام">
          {([['open', 'مفتوحة'], ['done', 'تمت']] as const).map(([value, label]) => (
            <button key={value} type="button" className={`segmented-tab ${status === value ? 'active' : ''}`} aria-pressed={status === value} onClick={() => setStatus(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && <Alert tone="critical">{error}</Alert>}
      {!tasks ? (
        !error && <div className="empty-box">جاري التحميل...</div>
      ) : tasks.length === 0 ? (
        <div className="empty-box">{status === 'done' ? 'لا توجد مهام منتهية.' : 'لا توجد مهام مفتوحة.'}</div>
      ) : (
        groups.map((group) => (
          <PageModule key={group.id} title={group.label ? `${group.label} (${group.tasks.length})` : undefined} noPadding>
            <ul className="task-list">
              {group.tasks.map((task) => (
                <li
                  key={task.id}
                  className={`task-row ${task.is_done ? 'is-done' : ''} ${task.color ? 'has-color' : ''}`}
                  style={{ '--task-color': colorHex(task.color) } as CSSProperties}
                >
                  <Checkbox
                    checked={task.is_done}
                    disabled={busy}
                    ariaLabel={`${task.is_done ? 'إعادة فتح' : 'إنجاز'}: ${task.title}`}
                    onChange={(is_done) => void run(() => updateTask(task.id, { is_done }))}
                  />
                  {task.due_at && (
                    <div className={`task-time ${group.id === 'late' ? 'is-late' : ''}`}>
                      <span className="task-hours">{timeLabel(task)}</span>
                      {group.id !== 'today' && <span>{dayLabel(task)}</span>}
                    </div>
                  )}
                  <div className="task-text">
                    <bdi className="task-title">{task.title}</bdi>
                    {task.notes && <div className="task-notes"><bdi>{task.notes}</bdi></div>}
                    <div className="task-meta">
                      {task.done_at && <span>تمت {formatArabicDateTime(task.done_at)}</span>}
                      {view === 'given' && task.user_name && <span>الموظف: <bdi>{task.user_name}</bdi></span>}
                      {view === 'mine' && task.given_by && <span>من <bdi>{task.given_by}</bdi></span>}
                      {task.is_from_google && <Badge dot={false}>من تقويم جوجل</Badge>}
                    </div>
                  </div>
                  {task.can_edit && (
                    <div className="task-actions">
                      <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={`تعديل: ${task.title}`} onClick={() => setEdited(task)} />
                      <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={`حذف: ${task.title}`} onClick={() => setDeleting(task)} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </PageModule>
        ))
      )}
      {isAdminRole(user?.role) && <GoogleCalendarCard />}

      {(adding || edited) && (
        <TaskModal
          task={edited}
          userId={userId}
          staff={staff}
          onClose={() => { setAdding(false); setEdited(null); }}
          onSaved={() => { setAdding(false); setEdited(null); void changed(); }}
        />
      )}
      <ConfirmActionModal
        open={deleting !== null}
        title="حذف المهمة"
        message={`ستُحذف «${deleting?.title ?? ''}» نهائياً من النظام ومن تقويم جوجل.`}
        confirmText="حذف"
        loading={busy}
        onClose={() => setDeleting(null)}
        onConfirm={() => run(() => deleteTask(deleting!.id))}
      />
    </div>
  );
}
