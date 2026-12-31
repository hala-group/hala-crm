/**
 * Role-based access & permission helpers mirrored from Angular PermissionsService.
 */

export function normalizeUserRole(role?: string | null): string {
  const r = (role || '').trim().toLowerCase();
  if (r === 'supervisor') return 'sales_supervisor';
  if (r === 'support') return 'tech_support';
  return r;
}

export function isAdminRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'admin';
}

export function isSupervisorRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'sales_supervisor';
}

export function isSalesRepRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'sales_rep';
}

export function isSupportRole(role?: string | null): boolean {
  return normalizeUserRole(role) === 'tech_support';
}

export function hasAnyRole(role: string | null | undefined, allowedRoles?: string[]): boolean {
  if (!allowedRoles || allowedRoles.length === 0) return true;
  const current = normalizeUserRole(role);
  return allowedRoles.map((r) => normalizeUserRole(r)).includes(current);
}

export function getDefaultHomeRoute(role?: string | null): string {
  return isSupportRole(role) ? '/orders' : '/';
}
