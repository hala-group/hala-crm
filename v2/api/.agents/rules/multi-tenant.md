# Multi-Tenant Rules

## Core Principle
Every API request operates within a single tenant context.
The `tenant_id` is extracted from the JWT token payload and injected
into every database query automatically.

## How Tenant Context Flows

1. User logs in → JWT token includes `tenantId` in payload.
2. `JwtStrategy` validates the token and attaches `{ userId, tenantId, role }` 
   to `request.user`.
3. `TenantInterceptor` (global) reads `request.user.tenantId` and makes 
   it available via `@TenantId()` decorator.
4. Every service method that touches the database receives `tenantId` 
   as its first parameter (or uses it from the injected context).
5. `TenantScopeInterceptor` runs the request inside its company, and the
   database layer adds `tenant_id` to every query. A query without a company fails.

## Implementation Pattern

### Custom Decorator:
```typescript
// @TenantId() extracts tenantId from the request
export const TenantId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest();
    return request.user?.tenantId;
  },
);
```

### Service Pattern:
```typescript
// Every service method is scoped by tenantId
async findAll(tenantId: string): Promise<Lead[]> {
  return this.leadRepo.find({
    where: { tenantId },
    relations: ['customer', 'assignedTo'],
  });
}
```

### Controller Pattern:
```typescript
@Get()
findAll(@TenantId() tenantId: string) {
  return this.leadsService.findAll(tenantId);
}
```

## Domains
- Leads, orders, conversations and WhatsApp numbers belong to one domain; a customer belongs to the company and lists its `domain_ids`.
- `SessionService` reads the caller's domains and numbers on every request, and the database layer adds them to queries on domain data. A guard alone is not enough.
- A conversation needs both the domain and the number.
- `X-Domain-Id` can only narrow what the caller may already see.
- After changing a user's access, call `SessionService.accessChanged`, so that open connections follow and the interface reloads.
- A domain or service with linked data is stopped, not deleted.
- `src/app.domains.spec.ts` proves the separation over REST, search, files and live events. Extend it with each new entity or event.

## Strict Rules
- Pass `tenant_id` in the filter as well; the database layer is the second guard.
- **NEVER** let a user from tenant A see data from tenant B.
- **NEVER** pass `tenant_id` from the client request body or query 
  params — always extract it from JWT.
- **NEVER** hardcode a tenant ID anywhere in the code.
- A record can refer only to records of its own tenant; saving checks this.
- Unique constraints (email, order_number, etc.) are always 
  scoped per-tenant using composite unique indexes.
