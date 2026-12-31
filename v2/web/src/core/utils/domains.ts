import type { Domain } from '../api/domains.api';

/** Lists and reports limited to the chosen domain. Opening a single record is not. */
const SCOPED_PATHS = new Set([
  '/leads',
  '/emails',
  '/emails/waiting',
  '/orders',
  '/customers',
  '/customers/map-pins',
  '/dashboard/summary',
  '/performance/kpis',
  '/performance/leaderboard',
  '/service-reports',
  '/service-reports/options',
  '/service-reports/records',
  '/service-reports/export',
  '/inbox/conversations',
  '/inbox/labels',
]);

export function isDomainScoped(method: string | undefined, path: string): boolean {
  return (method || 'GET').toUpperCase() === 'GET' && SCOPED_PATHS.has(path.split('?')[0]);
}

let chosenId: string | null = null;
let changes = 0;

/** Used by the API client. Call it before the screens start loading for the new choice. */
export function chooseRequestDomain(id: string | null): void {
  chosenId = id;
  changes += 1;
}

/**
 * Runs a scoped request with the chosen domain. If the choice or the user's access changed while it
 * was in flight, it runs again, so no screen ever shows the data of the previous domain.
 */
export async function withRequestDomain<T>(run: (domainId: string | null) => Promise<T>): Promise<T> {
  for (;;) {
    const started = changes;
    try {
      const result = await run(chosenId);
      if (started === changes) return result;
    } catch (error) {
      if (started === changes) throw error;
    }
  }
}

export interface DomainState {
  domains: Domain[];
  /** null = all of the user's domains. */
  selectedId: string | null;
  status: 'idle' | 'ready' | 'failed';
  /** Grows whenever what the user may see, or chose to see, changes. */
  version: number;
}

export const INITIAL_DOMAIN_STATE: DomainState = {
  domains: [],
  selectedId: null,
  status: 'idle',
  version: 0,
};

const idsOf = (domains: Domain[]) => domains.map(({ id }) => id).sort().join();

/** `reload`: refresh the screens even if the domains are the same, since the numbers may have changed. */
export function applyLoadedDomains(
  state: DomainState,
  domains: Domain[],
  storedId: string | null,
  reload = false,
): DomainState {
  const wanted = state.selectedId ?? storedId;
  const selectedId = domains.length > 1 && domains.some(({ id }) => id === wanted) ? wanted : null;
  const isFirst = state.status !== 'ready';
  const changed =
    selectedId !== state.selectedId ||
    (!isFirst && (reload || idsOf(domains) !== idsOf(state.domains)));
  return { domains, selectedId, status: 'ready', version: state.version + (changed ? 1 : 0) };
}

/** Domain of a new record when there is no need to ask the user; otherwise ''. */
export function defaultDomainId(domains: Domain[], selectedId: string | null): string {
  const active = domains.filter(({ is_active }) => is_active);
  if (active.length === 1) return active[0].id;
  return active.find(({ id }) => id === selectedId)?.id ?? '';
}

/** Can work of this domain be assigned to the user? Everyone can until the domain is known. */
export function canWorkInDomain(
  domains: Domain[],
  user: { id: string; role: string },
  domainId: string | null | undefined,
): boolean {
  const domain = domains.find(({ id }) => id === domainId);
  return !domain || user.role === 'admin' || domain.member_ids.includes(user.id);
}
