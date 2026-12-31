import { useState } from 'react';
import { apiErrorMessage } from '../../core/api/client';
import { createTask, updateTask, type Task } from '../../core/api/tasks.api';
import { dueFromField, dueToField } from '../../core/utils/tasks';
import { Alert, Button, Checkbox, DateTimeField, Modal, Select, TextArea, TextField } from '../../ui';

interface Props {
  /** Null for a new one. */
  task: Task | null;
  userId: string;
  /** Whom the user can give a task to; empty when to nobody else. */
  staff: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}

export function TaskModal({ task, userId, staff, onClose, onSaved }: Props) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [isAllDay, setIsAllDay] = useState(task?.is_all_day ?? false);
  const [due, setDue] = useState(task ? dueToField(task) : '');
  const [employee, setEmployee] = useState(task?.user_id ?? userId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changeAllDay = (next: boolean) => {
    setIsAllDay(next);
    setDue((value) => (value ? (next ? value.slice(0, 10) : `${value.slice(0, 10)}T09:00`) : ''));
  };

  const save = async () => {
    if (busy || !title.trim()) return;
    setBusy(true);
    setError('');
    const values = { title: title.trim(), notes: notes.trim() || null, due_at: dueFromField(due, isAllDay), is_all_day: isAllDay && Boolean(due), user_id: employee };
    try {
      await (task ? updateTask(task.id, values) : createTask(values));
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ المهمة. حاول مرة أخرى.'));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={task ? 'تعديل المهمة' : 'مهمة جديدة'}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>إلغاء</Button>
          <Button variant="primary" loading={busy} disabled={busy || !title.trim()} onClick={() => void save()}>حفظ</Button>
        </>
      }
    >
      <form className="task-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <TextField label="المهمة" value={title} maxLength={300} autoFocus onChange={(event) => setTitle(event.target.value)} />
        <div className="task-due">
          {isAllDay ? (
            <TextField label="اليوم" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
          ) : (
            <DateTimeField label="الموعد" value={due} onChange={setDue} placeholder="بدون موعد" />
          )}
          <label className="task-all-day">
            <Checkbox checked={isAllDay} onChange={changeAllDay} ariaLabel="طوال اليوم" />
            <span>طوال اليوم</span>
          </label>
        </div>
        {!due && <p className="domain-muted">المهمة بدون موعد تبقى في النظام ولا تظهر في تقويم جوجل.</p>}
        {staff.length > 0 && (
          <Select
            label="الموظف"
            value={employee}
            onChange={setEmployee}
            options={[{ value: userId, label: 'أنا' }, ...staff.map(({ id, name }) => ({ value: id, label: name }))]}
          />
        )}
        <TextArea label="ملاحظات" rows={4} value={notes} maxLength={5000} onChange={(event) => setNotes(event.target.value)} />
      </form>
    </Modal>
  );
}
