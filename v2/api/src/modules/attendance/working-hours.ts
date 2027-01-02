import { DEFAULT_WORK_DAYS, Tenant } from '../tenants/entities/tenant.entity';
import type { User } from '../users/entities/user.entity';

export const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The rules of attendance for one employee: those of the company, with the employee's own days and hours if they have any. */
export function companyRulesFor(tenant: Tenant, user: Pick<User, 'working_hours'> | null | undefined): Tenant {
  const own = user?.working_hours;
  if (!own) return tenant;
  return { ...tenant, work_days: own.work_days, shift_start_time: own.start_time, shift_end_time: own.end_time };
}

/** Whether a shift that begins on this date, YYYY-MM-DD, is work at all. */
export const isWorkDay = ({ work_days }: Tenant, date: string): boolean =>
  (work_days ?? DEFAULT_WORK_DAYS).includes(DAY_KEYS[new Date(`${date}T12:00:00Z`).getUTCDay()]);
