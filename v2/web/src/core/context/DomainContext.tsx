import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getDomains, type Domain } from '../api/domains.api';
import {
  applyLoadedDomains,
  canWorkInDomain,
  chooseRequestDomain,
  defaultDomainId,
  INITIAL_DOMAIN_STATE,
  type DomainState,
} from '../utils/domains';
import { useAuth } from './AuthContext';

const STORAGE_KEY = 'hala_domain';

interface DomainContextValue extends DomainState {
  /** Domains that accept new records. */
  active: Domain[];
  hasSeveral: boolean;
  isMissing: boolean;
  selected: Domain | null;
  defaultId: string;
  nameOf: (id: string | null | undefined) => string;
  namesOfUser: (userId: string) => string[];
  canWork: (user: { id: string; role: string }, domainId: string | null | undefined) => boolean;
  select: (id: string | null) => void;
  load: (reload?: boolean) => Promise<void>;
}

const DomainContext = createContext<DomainContextValue | null>(null);

function readStoredId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeId(id: string | null): void {
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // The choice then lasts until the page is reloaded.
  }
}

/** The user's domains and the one chosen in the top bar. Screens reload when `version` grows. */
export function DomainProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [state, setState] = useState<DomainState>(INITIAL_DOMAIN_STATE);
  const stateRef = useRef(state);
  const latestLoad = useRef(0);
  const reloadWanted = useRef(false);

  const commit = useCallback((next: DomainState) => {
    if (next.version !== stateRef.current.version) chooseRequestDomain(next.selectedId);
    stateRef.current = next;
    setState(next);
  }, []);

  const load = useCallback(
    async (reload = false) => {
      latestLoad.current += 1;
      const current = latestLoad.current;
      reloadWanted.current ||= reload;
      try {
        const domains = await getDomains();
        if (current !== latestLoad.current) return;
        const next = applyLoadedDomains(stateRef.current, domains, readStoredId(), reloadWanted.current);
        reloadWanted.current = false;
        commit(next);
      } catch {
        if (current === latestLoad.current && stateRef.current.status === 'idle') {
          commit({ ...stateRef.current, status: 'failed' });
        }
      }
    },
    [commit],
  );

  // Each session starts without the domains of the previous user.
  useEffect(() => {
    latestLoad.current += 1;
    reloadWanted.current = false;
    commit({ ...INITIAL_DOMAIN_STATE, version: stateRef.current.version + 1 });
    if (token) void load();
  }, [token, commit, load]);

  const select = useCallback(
    (id: string | null) => {
      if (id === stateRef.current.selectedId) return;
      storeId(id);
      commit({ ...stateRef.current, selectedId: id, version: stateRef.current.version + 1 });
    },
    [commit],
  );

  const value = useMemo<DomainContextValue>(() => {
    const { domains, selectedId, status } = state;
    return {
      ...state,
      active: domains.filter(({ is_active }) => is_active),
      hasSeveral: domains.length > 1,
      isMissing: status === 'ready' && domains.length === 0,
      selected: domains.find(({ id }) => id === selectedId) ?? null,
      defaultId: defaultDomainId(domains, selectedId),
      nameOf: (id) => domains.find((domain) => domain.id === id)?.name ?? '',
      namesOfUser: (userId) =>
        domains.filter(({ member_ids }) => member_ids.includes(userId)).map(({ name }) => name),
      canWork: (user, domainId) => canWorkInDomain(domains, user, domainId),
      select,
      load,
    };
  }, [state, select, load]);

  return <DomainContext.Provider value={value}>{children}</DomainContext.Provider>;
}

export function useDomains(): DomainContextValue {
  const ctx = useContext(DomainContext);
  if (!ctx) throw new Error('useDomains must be used within DomainProvider');
  return ctx;
}

/** Domain of a record being created: starts at the obvious one, and asks only if there are several. */
export function useNewRecordDomain(initialId = '') {
  const { active, defaultId } = useDomains();
  const [chosen, setChosen] = useState(initialId);
  const domainId = active.some(({ id }) => id === chosen) ? chosen : defaultId;
  return { domainId, setDomainId: setChosen, isMissing: active.length > 1 && !domainId };
}
