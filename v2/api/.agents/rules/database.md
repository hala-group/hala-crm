# Database Rules

MongoDB through Mongoose, behind a small layer in `src/database`.

## Entities
- Decorate classes with the decorators of `src/database/entity`. Add each new entity to its module with `DatabaseModule.forFeature`.
- IDs are ObjectIds, shown as strings. Amounts are numbers rounded to cents.
- Text comparison ignores letter case (collation), also in unique indexes. Unique keys include `tenant_id`.
- Each `BelongsTo` key gets an index. Declare other indexes on the entity.
- State on the relation what deleting its target does: refuse, clear the key, or delete the record too.

## Queries
- Use `Repository` in services. Do not import Mongoose models there.
- Every query on company data runs inside a company. Requests set it; timers, webhooks and scripts use `runAsTenant(tenantId, work)`. Use `runAsSystem(work)` only to find out which company something belongs to, or for work on all of them.
- Saving checks that every referenced record exists in the same company.
- Never build a filter from raw input. Search text goes through the helpers that escape it.

## Transactions
- Changes that belong together use `repository.transaction(async () => ...)`. Every repository joins it on its own.
- Await one operation after the other inside a transaction; MongoDB does not allow parallel ones.
- The work may run again after a conflict, so send emails, events and audit entries after it.

## Tests
- Test queries on the temporary MongoDB with `openTestDatabase()` (service) or `startTestApp()` (HTTP), not with mocked repositories.
- `src/app.isolation.spec.ts` calls every route as two companies. Add a record of each new entity to `test/support/company.ts`.
