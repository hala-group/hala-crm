import { type CSSProperties, useState } from 'react';
import { Check } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { createTask, updateTask, type Task } from '../../core/api/tasks.api';
import { endDayLabel, slotOf, TASK_COLORS, valuesOf, withEnd, withStart } from '../../core/utils/tasks';
import { Alert, Button, Checkbox, Modal, Select, TextArea, TextField } from '../../ui';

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
  const [slot, setSlot] = useState(() => slotOf(task ?? { due_at: null, ends_at: null, is_all_day: false }));
  const [color, setColor] = useState(task?.color ?? null);
  const [employee, setEmployee] = useState(task?.user_id ?? userId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const canSave = !busy && Boolean(title.trim()) && (isAllDay || !slot.day || Boolean(slot.from));
  const endDay = isAllDay ? '' : endDayLabel(slot);
  // A day needs a start; an hour is the usual length.
  const changeDay = (day: string) => setSlot((now) => (day && !now.from ? { day, from: '09:00', to: '10:00', days: 0 } : { ...now, day }));
  const changeAllDay = (next: boolean) => {
    setIsAllDay(next);
    changeDay(slot.day);
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError('');
    const values = { title: title.trim(), notes: notes.trim() || null, color, ...valuesOf(slot, isAllDay), user_id: employee };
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
          <Button variant="primary" loading={busy} disabled={!canSave} onClick={() => void save()}>حفظ</Button>
        </>
      }
    >
      <form className="task-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <TextField label="المهمة" value={title} maxLength={300} autoFocus onChange={(event) => setTitle(event.target.value)} />
        <div className="task-due">
          <TextField className="task-day" label="اليوم" type="date" value={slot.day} onChange={(event) => changeDay(event.target.value)} />
          {!isAllDay && (
            <>
              <TextField label="من" type="time" value={slot.from} disabled={!slot.day} onChange={(event) => setSlot(withStart(slot, event.target.value))} />
              <TextField label="إلى (اختياري)" type="time" value={slot.to} disabled={!slot.day} onChange={(event) => setSlot(withEnd(slot, event.target.value))} />
            </>
          )}
          <label className="task-all-day">
            <Checkbox checked={isAllDay} onChange={changeAllDay} ariaLabel="طوال اليوم" />
            <span>طوال اليوم</span>
          </label>
        </div>
        {endDay && <p className="domain-muted">تنتهي المهمة يوم {endDay}.</p>}
        {!slot.day && <p className="domain-muted">المهمة بدون موعد تبقى في النظام ولا تظهر في تقويم جوجل.</p>}
        <fieldset className="task-colors">
          <legend className="stripe-field-label">اللون</legend>
          {[{ id: null, label: 'بدون لون', hex: undefined }, ...TASK_COLORS].map(({ id, label, hex }) => (
            <label key={label} className="task-color" title={label} style={{ '--task-color': hex } as CSSProperties}>
              <input type="radio" name="task-color" aria-label={label} checked={color === id} onChange={() => setColor(id)} />
              <span aria-hidden="true">{color === id && <Check size={16} />}</span>
            </label>
          ))}
        </fieldset>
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
