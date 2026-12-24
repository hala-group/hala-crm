import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { type FeatureKey, type Permission } from '@hala/shared';
import { PermissionsStore } from './permissions.store';

export const permissionGuard = (permission: Permission, feature?: FeatureKey): CanActivateFn => () => {
  const permissions = inject(PermissionsStore);
  const router = inject(Router);
  if (permission === 'conversations:read') {
    // The inbox is the landing page: a user without a number gets the dashboard explanation instead of a denial.
    return permissions.can(permission) || permissions.can('conversations:read_all') ? true : router.createUrlTree(['/dashboard']);
  }
  const allowed = permissions.can(permission) || (permission === 'companies:read' && permissions.can('companies:read_all')) ||
    (permission === 'followups:read' && permissions.can('followups:read_all'));
  return allowed && (!feature || permissions.feature(feature)) ? true : router.createUrlTree(['/access-denied']);
};

/** Employees read and reply to email inside conversations; this page only configures and reviews the mailbox. */
export const canOpenEmailPage = (permissions: Pick<InstanceType<typeof PermissionsStore>, 'can' | 'feature'>): boolean =>
  permissions.can('emails:manage') || (permissions.can('emails:review') && permissions.feature('email-sync'));

export const emailPageGuard: CanActivateFn = () =>
  canOpenEmailPage(inject(PermissionsStore)) ? true : inject(Router).createUrlTree(['/access-denied']);

export const accountManagementGuard: CanActivateFn = () => {
  const permissions = inject(PermissionsStore);
  const router = inject(Router);
  const allowed = permissions.can('accounts:create') || permissions.can('accounts:update') ||
    permissions.can('accounts:delete') || permissions.can('accounts:connect') || permissions.can('accounts:members');
  return allowed ? true : router.createUrlTree(['/access-denied']);
};
