import {
  formatArabicDateTimeInTimezone,
  getFriendlyTimezoneName,
  zonedDateTimeToUtcDate,
} from '../../../core/utils/calling-time';
import { company } from '../../../core/utils/company';
import { DateTimeField } from '../../../ui';

export interface FollowUpFieldProps {
  /** The date and time at the customer's place. */
  value: string;
  onChange: (value: string) => void;
  timezone: string;
  label?: string;
}

/** The next follow-up, chosen in the customer's time and shown in that of the staff as well. */
export function FollowUpField({ value, onChange, timezone, label = 'موعد المتابعة' }: FollowUpFieldProps) {
  const date = zonedDateTimeToUtcDate(value, timezone);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <DateTimeField
        label={`${label} (بتوقيت العميل: ${getFriendlyTimezoneName(timezone)})`}
        value={value}
        onChange={onChange}
        placeholder="اختر التاريخ والوقت..."
      />
      <span className="field-hint">
        {date
          ? `بتوقيت الشركة: ${formatArabicDateTimeInTimezone(date, company().timezone)}`
          : 'بدون موعد لن يصلك تذكير بالمتابعة.'}
      </span>
    </div>
  );
}
