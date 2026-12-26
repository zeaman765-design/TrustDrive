import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiClient, configureApiClient } from '../api/client.js';
import type { UiRole, UserDto } from '../types/api.js';

const TOKEN_STORAGE_KEY = 'trustdrive_auth_token';
const DEMO_USER_STORAGE_KEY = 'trustdrive_demo_ui_user';

export interface AuthContextValue {
  user: UserDto | null;
  token: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<UserDto>;
  loginDemoRole: (role: Extract<UiRole, 'ADMINISTRATOR' | 'DRIVER'>) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function getDashboardPathForRole(role: UiRole): string {
  switch (role) {
    case 'ADMINISTRATOR':
      return '/dashboard/admin';
    case 'DRIVING_SCHOOL':
      return '/dashboard/school';
    case 'EXAMINER':
      return '/dashboard/examiner';
    case 'LICENSING_AUTHORITY':
      return '/dashboard/authority';
    case 'VERIFIER':
      return '/dashboard/verifier';
    case 'DRIVER':
      return '/dashboard/driver';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<UserDto | null>(() => {
    try {
      const raw = localStorage.getItem(DEMO_USER_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as UserDto) : null;
    } catch {
      return null;
    }
  });
  const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(token && !user));

  const logout = useCallback(() => {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(DEMO_USER_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setToken(null);
    setUser(null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    configureApiClient({
      getToken: () => token,
      onUnauthorized: logout,
    });
  }, [token, logout]);

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    apiClient
      .getMe()
      .then((me) => {
        if (!cancelled) {
          setUser(me);
        }
      })
      .catch(() => {
        if (!cancelled) {
          logout();
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, logout]);

  const login = useCallback(async (email: string, password: string): Promise<UserDto> => {
    const res = await apiClient.login(email, password);
    try {
      localStorage.removeItem(DEMO_USER_STORAGE_KEY);
      localStorage.setItem(TOKEN_STORAGE_KEY, res.token);
    } catch {
      // ignore storage errors
    }
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  /**
   * UI-only view switching for Administrator and Driver dashboards without
   * introducing DEFAULT_ADMIN_ROLE signing keys to the backend.
   */
  const loginDemoRole = useCallback(
    (role: Extract<UiRole, 'ADMINISTRATOR' | 'DRIVER'>) => {
      const now = new Date().toISOString();
      const demoUser: UserDto =
        role === 'ADMINISTRATOR'
          ? {
              id: 'ui-admin-view',
              email: 'admin.view@trustdrive.local',
              fullName: 'System Administrator (UI View)',
              role: 'ADMINISTRATOR',
              walletAddress: '0x0000000000000000000000000000000000000000',
              organizationName: 'TrustDrive Governance (Read-Only UI)',
              isActive: true,
              createdAt: now,
              updatedAt: now,
            }
          : {
              id: 'ui-driver-view',
              email: 'driver.view@trustdrive.local',
              fullName: 'Abebe Bikila (Driver Portal)',
              role: 'DRIVER',
              walletAddress: '0x0000000000000000000000000000000000000000',
              organizationName: 'Public License Holder',
              isActive: true,
              createdAt: now,
              updatedAt: now,
            };

      try {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(demoUser));
      } catch {
        // ignore storage errors
      }
      setToken(null);
      setUser(demoUser);
      setIsLoading(false);
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isLoading,
      isAuthenticated: Boolean(user),
      login,
      loginDemoRole,
      logout,
    }),
    [user, token, isLoading, login, loginDemoRole, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
