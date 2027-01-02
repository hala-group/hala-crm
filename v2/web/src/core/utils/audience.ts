/** Whom something is for. Any of the conditions is enough. */
export interface Audience {
  everyone: boolean;
  user_ids: string[];
  roles: string[];
  domain_ids: string[];
}

export interface AudienceOption {
  /** `all`, or `role:`, `domain:` or `user:` with an ID. */
  value: string;
  label: string;
}

export const NOBODY: Audience = { everyone: false, user_ids: [], roles: [], domain_ids: [] };
export const EVERYONE: AudienceOption = { value: 'all', label: 'كل الموظفين' };

const ROLES: AudienceOption[] = [
  { value: 'role:sales_supervisor', label: 'كل مشرفي المبيعات' },
  { value: 'role:sales_rep', label: 'كل موظفي المبيعات' },
  { value: 'role:tech_support', label: 'كل الدعم الفني' },
  { value: 'role:admin', label: 'كل المدراء' },
];

export function audienceOptions(
  domains: { id: string; name: string }[], users: { id: string; name: string; is_active: boolean }[],
): AudienceOption[] {
  return [
    EVERYONE,
    ...ROLES,
    ...domains.map(({ id, name }) => ({ value: `domain:${id}`, label: `مجال ${name}` })),
    ...users.map(({ id, name, is_active }) => ({ value: `user:${id}`, label: is_active ? name : `${name} (موقوف)` })),
  ];
}

export const keysOf = ({ everyone, user_ids, roles, domain_ids }: Audience): string[] => everyone ? [EVERYONE.value] : [
  ...roles.map((id) => `role:${id}`), ...domain_ids.map((id) => `domain:${id}`), ...user_ids.map((id) => `user:${id}`),
];

export function audienceFrom(keys: string[]): Audience {
  if (keys.includes(EVERYONE.value)) return { ...NOBODY, everyone: true };
  const ids = (kind: string) => keys.filter((key) => key.startsWith(`${kind}:`)).map((key) => key.slice(kind.length + 1));
  return { everyone: false, user_ids: ids('user'), roles: ids('role'), domain_ids: ids('domain') };
}

export const isNobody = (audience: Audience): boolean => keysOf(audience).length === 0;

export const audienceLabels = (audience: Audience, options: AudienceOption[]): string[] =>
  keysOf(audience).map((key) => options.find(({ value }) => value === key)?.label ?? 'محذوف');
