import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/** The tenant comes only from the verified session, never from headers or the request body. */
export const TenantId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user?.tenantId,
);
