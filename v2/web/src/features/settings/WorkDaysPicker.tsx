import { CheckCircle2, Circle } from 'lucide-react';
import { WORK_DAYS } from './settings.constants';

/** The days of the week on which someone works; the last one cannot be taken away. */
export function WorkDaysPicker({ value, onChange }: { value: string[]; onChange: (days: string[]) => void }) {
  const toggle = (day: string) => {
    if (!value.includes(day)) onChange([...value, day]);
    else if (value.length > 1) onChange(value.filter((other) => other !== day));
  };
  return (
    <div className="settings-days-row">
      {WORK_DAYS.map(({ key, label }) => {
        const active = value.includes(key);
        return (
          <button key={key} type="button" aria-pressed={active} className={`settings-day-pill ${active ? 'active' : ''}`} onClick={() => toggle(key)}>
            {active ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
