/** Like the API: whoever is no administrator is a sales employee, also with a role from before. */
export function normalizeUserRole(role?: string | null): string {
  const name = (role || '').trim().toLowerCase();
  return name && name !== 'admin' ? 'sales_rep' : name;
}

export function isAdminRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'admin';
}

export function isSalesRepRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'sales_rep';
}

export function hasAnyRole(role: string | null | undefined, allowedRoles?: string[]): boolean {
  if (!allowedRoles || allowedRoles.length === 0) return true;
  const current = normalizeUserRole(role);
  return allowedRoles.map((r) => normalizeUserRole(r)).includes(current);
}
