import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isAccountPermission, policyFor, subject, type Permission } from '@hala/shared';
import { type AuthenticatedRequest } from './auth.types.js';
import { POLICY } from './check-policy.decorator.js';

@Injectable()
export class PoliciesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<Permission>(POLICY, [context.getHandler(), context.getClass()]);
    if (!permission) return true;
    const principal = context.switchToHttp().getRequest<AuthenticatedRequest>().principal;
    const policy = policyFor(permission);
    const impliedPermissions: Partial<Record<Permission, Permission>> = {
      'conversations:read': 'conversations:read_all',
      'followups:read': 'followups:read_all',
      'followups:manage': 'followups:manage_all',
      'companies:read': 'companies:read_all',
      'individuals:read': 'individuals:read_all'
    };
    const hasPermission = Boolean(principal && (principal.role.permissions.includes(permission) ||
      (impliedPermissions[permission] && principal.role.permissions.includes(impliedPermissions[permission]!))));
    if (!principal || !policy || !hasPermission ||
      (!isAccountPermission(permission) && !principal.ability.can(policy[0], subject(policy[1], { tenantId: principal.tenantId })))) {
      throw new ForbiddenException('Permission denied');
    }
    return true;
  }
}
