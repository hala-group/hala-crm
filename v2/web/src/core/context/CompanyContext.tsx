import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getTenantSettings } from '../api/settings.api';
import { DEFAULT_COMPANY, setCompany, type CompanySettings } from '../utils/company';
import { useAuth } from './AuthContext';

interface CompanyContextValue extends CompanySettings {
  /** False while the settings of the signed-in user's company are loading. */
  ready: boolean;
  reload: () => Promise<void>;
}

const CompanyContext = createContext<CompanyContextValue | null>(null);

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [settings, setSettings] = useState<CompanySettings>(DEFAULT_COMPANY);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const tenant = await getTenantSettings();
    const next: CompanySettings = {
      currency: tenant.currency || DEFAULT_COMPANY.currency,
      country: tenant.country || DEFAULT_COMPANY.country,
      timezone: tenant.timezone || DEFAULT_COMPANY.timezone,
      renewalDays: tenant.renewal_reminder_days ?? DEFAULT_COMPANY.renewalDays,
      renewalTemplate: tenant.renewal_reminder_template?.trim() || '',
    };
    setCompany(next);
    setSettings(next);
  }, []);

  useEffect(() => {
    if (!token) {
      setLoadedFor(null);
      return;
    }
    let cancelled = false;
    // Without the settings the screens still work; amounts then show no currency.
    reload()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadedFor(token);
      });
    return () => {
      cancelled = true;
    };
  }, [token, reload]);

  // A renewed token of the same session does not hide the screens again.
  const value = useMemo(() => ({ ...settings, ready: loadedFor !== null, reload }), [settings, loadedFor, reload]);
  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function useCompany(): CompanyContextValue {
  const ctx = useContext(CompanyContext);
  if (!ctx) throw new Error('useCompany must be used within CompanyProvider');
  return ctx;
}
