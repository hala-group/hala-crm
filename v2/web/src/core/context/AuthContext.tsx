import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getCurrentRole, type AuthUser } from '../api/auth.api';
import { getStoredToken, setUnauthorizedHandler } from '../api/client';

const TOKEN_KEY = 'hala_token';
const USER_KEY = 'hala_user';

interface AuthContextValue {
  isLoggedIn: boolean;
  token: string | null;
  user: AuthUser | null;
  tenantId: string | null;
  loginSuccess: (token: string, user: AuthUser) => void;
  logout: () => void;
  refreshRole: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readInitialAuth(): { token: string | null; user: AuthUser | null } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    const user = rawUser ? (JSON.parse(rawUser) as AuthUser) : null;
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(() => readInitialAuth(), []);
  const [token, setToken] = useState<string | null>(initial.token);
  const [user, setUser] = useState<AuthUser | null>(initial.user);

  const loginSuccess = useCallback((nextToken: string, nextUser: AuthUser) => {
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
  }, [logout]);

  const refreshRole = useCallback(async () => {
    const asked = getStoredToken();
    if (!asked) return;
    const role = await getCurrentRole().catch(() => null);
    // Someone else may have signed in meanwhile.
    if (!role || getStoredToken() !== asked) return;
    setUser((current) => {
      if (!current || current.role === role) return current;
      const next = { ...current, role };
      localStorage.setItem(USER_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  useEffect(() => void refreshRole(), [refreshRole]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isLoggedIn: Boolean(token),
      token,
      user,
      tenantId: user?.tenant_id ?? null,
      loginSuccess,
      logout,
      refreshRole,
    }),
    [token, user, loginSuccess, logout, refreshRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
