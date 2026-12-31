import { AsyncLocalStorage } from 'node:async_hooks';

/** One business domain a user may work in. `accountIds` lists the allowed WhatsApp numbers; null means all of them. */
export interface DomainGrant {
  domainId: string;
  accountIds: string[] | null;
}

/**
 * Whose data the running code may touch: one company, or every company (system tasks only).
 * `grants` narrows a company to some of its domains; null means the whole company.
 */
type Scope = { tenantId: string; grants: DomainGrant[] | null } | 'system';

const storage = new AsyncLocalStorage<Scope>();

export const currentScope = (): Scope | undefined => storage.getStore();

/** The domains the running code is limited to, or null when it is not limited. */
export const currentGrants = (): DomainGrant[] | null => {
  const scope = currentScope();
  return scope && scope !== 'system' ? scope.grants : null;
};

/** Limits every query made inside `work` to one company and, with `grants`, to these domains of it. */
export const runAsTenant = <R>(tenantId: string, work: () => R, grants: DomainGrant[] | null = null): R =>
  storage.run({ tenantId: String(tenantId), grants }, work);

/**
 * Lets `work` see every domain of the current company. For rules that hold for the whole company,
 * such as one customer per phone number. Never return what it finds without checking it first.
 */
export const acrossDomains = <R>(work: () => R): R => {
  const scope = currentScope();
  return scope && scope !== 'system' ? runAsTenant(scope.tenantId, work) : work();
};

/**
 * Lets `work` query all companies. Only for code that cannot know the company yet
 * (sign-in) or that serves all of them (timers, seeding, the WhatsApp engine).
 */
export const runAsSystem = <R>(work: () => R): R => storage.run('system', work);
