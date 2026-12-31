import type { TeamUser } from '../../core/api/users.api';

export interface OwnerPickerProps {
  label: string;
  owners: TeamUser[];
  selected: string[];
  onChange: (ids: string[]) => void;
}

/** Keeps the order in which the employees are shown, because records are given out in that order. */
export function OwnerPicker({ label, owners, selected, onChange }: OwnerPickerProps) {
  if (!owners.length) return <p className="directory-hint">لا يوجد موظف مبيعات يمكن الإسناد إليه في هذا المجال.</p>;
  const toggle = (id: string) =>
    onChange(owners.map((owner) => owner.id).filter((owner) => (owner === id) !== selected.includes(owner)));
  return (
    <div className="directory-owners" role="group" aria-label={label}>
      {owners.map(({ id, name }) => (
        <label key={id} className={selected.includes(id) ? 'is-selected' : ''}>
          <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
          {name}
        </label>
      ))}
    </div>
  );
}
