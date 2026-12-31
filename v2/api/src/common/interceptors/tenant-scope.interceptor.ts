import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { DomainGrant, runAsTenant } from '../../database';
import type { SessionUser } from '../../modules/session/session.service';

/** Header with the ID of the domain chosen in the interface. It can only narrow what the user may see. */
export const DOMAIN_HEADER = 'x-domain-id';

/** Limits every query made by a request or a socket message to the company and the domains of its user. */
@Injectable()
export class TenantScopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const isSocket = context.getType() === 'ws';
    const request = isSocket ? undefined : context.switchToHttp().getRequest();
    const user: SessionUser | undefined = isSocket
      ? context.switchToWs().getClient().data?.user
      : request?.user;
    if (!user?.tenantId) return next.handle();
    const grants = narrow(user.grants, request?.headers[DOMAIN_HEADER]);
    return new Observable((subscriber) =>
      runAsTenant(user.tenantId, () => next.handle().subscribe(subscriber), grants),
    );
  }
}

function narrow(grants: DomainGrant[] | null, domainId: unknown): DomainGrant[] | null {
  if (!domainId) return grants;
  if (typeof domainId !== 'string' || !/^[0-9a-f]{24}$/i.test(domainId)) return [];
  if (!grants) return [{ domainId, accountIds: null }];
  return grants.filter((grant) => grant.domainId === domainId.toLowerCase());
}
