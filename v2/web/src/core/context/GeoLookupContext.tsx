import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  CALL_WINDOW_UPDATED_EVENT,
  readCallWindowConfig,
  type CallWindowConfig,
} from '../utils/call-window-config';
import { useAuth } from './AuthContext';

export interface GeoLookupOpenOptions {
  query?: string;
  leadId?: string | null;
  orderId?: string | null;
  customerName?: string | null;
}

interface GeoLookupContextValue {
  isOpen: boolean;
  initialQuery: string;
  contextLeadId: string | null;
  contextOrderId: string | null;
  contextCustomerName: string | null;
  callWindow: CallWindowConfig;
  open: (arg?: string | GeoLookupOpenOptions) => void;
  close: () => void;
}

const GeoLookupContext = createContext<GeoLookupContextValue | null>(null);

export function GeoLookupProvider({ children }: { children: ReactNode }) {
  const { tenantId } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState('');
  const [contextLeadId, setContextLeadId] = useState<string | null>(null);
  const [contextOrderId, setContextOrderId] = useState<string | null>(null);
  const [contextCustomerName, setContextCustomerName] = useState<string | null>(null);
  const [callWindow, setCallWindow] = useState<CallWindowConfig>(() =>
    readCallWindowConfig(tenantId),
  );

  useEffect(() => {
    setCallWindow(readCallWindowConfig(tenantId));
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<CallWindowConfig>).detail;
      if (detail?.startTime && detail?.endTime) {
        setCallWindow(detail);
      } else {
        setCallWindow(readCallWindowConfig(tenantId));
      }
    };
    window.addEventListener(CALL_WINDOW_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(CALL_WINDOW_UPDATED_EVENT, onUpdated);
  }, [tenantId]);

  const open = useCallback((arg?: string | GeoLookupOpenOptions) => {
    if (typeof arg === 'string') {
      setInitialQuery(arg);
      setContextLeadId(null);
      setContextOrderId(null);
      setContextCustomerName(null);
    } else if (arg && typeof arg === 'object') {
      setInitialQuery(arg.query || '');
      setContextLeadId(arg.leadId || null);
      setContextOrderId(arg.orderId || null);
      setContextCustomerName(arg.customerName || null);
    } else {
      setInitialQuery('');
      setContextLeadId(null);
      setContextOrderId(null);
      setContextCustomerName(null);
    }
    setIsOpen(true);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
    setInitialQuery('');
    setContextLeadId(null);
    setContextOrderId(null);
    setContextCustomerName(null);
  }, []);

  const value = useMemo(
    () => ({
      isOpen,
      initialQuery,
      contextLeadId,
      contextOrderId,
      contextCustomerName,
      callWindow,
      open,
      close,
    }),
    [
      isOpen,
      initialQuery,
      contextLeadId,
      contextOrderId,
      contextCustomerName,
      callWindow,
      open,
      close,
    ],
  );

  return <GeoLookupContext.Provider value={value}>{children}</GeoLookupContext.Provider>;
}

export function useGeoLookup(): GeoLookupContextValue {
  const ctx = useContext(GeoLookupContext);
  if (!ctx) {
    throw new Error('useGeoLookup must be used within GeoLookupProvider');
  }
  return ctx;
}
