import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { TENANT_ID } from '../firebase';
import {
  DEFAULT_SECTOR_ACCESSES,
  resolveLinkedProductionSector,
  ROLE_META,
  usernameToSlug,
  type ProductionSector,
  type PublicSectorUser,
  type UserProfile,
  type UserRole,
} from '../types/pcp';

export interface AuthenticatedSessionUser {
  uid: string;
  username: string;
  usernameSlug: string;
  displayName: string;
  role: Exclude<UserRole, 'visualizacao'>;
  sector: string;
  isPrimaryAdmin: boolean;
}

interface AuthContextValue {
  user: AuthenticatedSessionUser | null;
  profile: UserProfile | null;
  authToken: string | null;
  isPrimaryAdmin: boolean;
  realRole: UserRole;
  effectiveRole: UserRole;
  effectiveSector: ProductionSector | null;
  isSectorLeaderView: boolean;
  permissions: (typeof ROLE_META)[UserRole];
  previewRole: UserRole | null;
  previewSector: ProductionSector | null;
  setPreviewRole: (role: UserRole | null, sector?: ProductionSector | null) => void;
  availableUsers: PublicSectorUser[];
  needsAdminSetup: boolean;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  refreshBootstrapStatus: () => Promise<void>;
  loginWithCredentials: (username: string, password: string) => Promise<boolean>;
  setupPrimaryAdmin: (password: string) => Promise<boolean>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function fallbackPublicUsers(): PublicSectorUser[] {
  return DEFAULT_SECTOR_ACCESSES.map((u) => ({
    id: usernameToSlug(u.username),
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    sector: u.sector,
    isPrimaryAdmin: u.isPrimaryAdmin,
    active: true,
    passwordConfigured: false,
  }));
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Bearer session token and user state live strictly in React memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [sessionUser, setSessionUser] = useState<AuthenticatedSessionUser | null>(null);
  const [availableUsers, setAvailableUsers] = useState<PublicSectorUser[]>(fallbackPublicUsers);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [previewRole, setPreviewRoleState] = useState<UserRole | null>(null);
  const [previewSector, setPreviewSectorState] = useState<ProductionSector | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/bootstrap-status', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error('Não foi possível carregar os usuários cadastrados.');
      }
      const data = (await res.json()) as {
        needsAdminSetup?: boolean;
        users?: PublicSectorUser[];
      };
      setNeedsAdminSetup(Boolean(data.needsAdminSetup));
      if (Array.isArray(data.users) && data.users.length > 0) {
        setAvailableUsers(data.users);
      }
    } catch (err) {
      console.warn('[Auth] Falha ao consultar bootstrap-status:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshBootstrapStatus();
  }, [refreshBootstrapStatus]);

  const loginWithCredentials = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setAuthError(null);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        const data = (await res.json()) as {
          token?: string;
          user?: AuthenticatedSessionUser;
          error?: string;
        };
        if (!res.ok || !data.token || !data.user) {
          setAuthError(data.error || 'Usuário/setor ou senha inválidos.');
          return false;
        }
        setAuthToken(data.token);
        setSessionUser(data.user);
        setPreviewRoleState(null);
        setPreviewSectorState(null);
        return true;
      } catch {
        setAuthError('Não foi possível conectar ao servidor de autenticação.');
        return false;
      }
    },
    [],
  );

  const setupPrimaryAdmin = useCallback(async (password: string): Promise<boolean> => {
    setAuthError(null);
    try {
      const res = await fetch('/api/auth/setup-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: AuthenticatedSessionUser;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        setAuthError(data.error || 'Não foi possível configurar a senha inicial.');
        return false;
      }
      setNeedsAdminSetup(false);
      setAuthToken(data.token);
      setSessionUser(data.user);
      setPreviewRoleState(null);
      setPreviewSectorState(null);
      void refreshBootstrapStatus();
      return true;
    } catch {
      setAuthError('Não foi possível conectar ao servidor para concluir o primeiro acesso.');
      return false;
    }
  }, [refreshBootstrapStatus]);

  const logout = useCallback(async () => {
    setPreviewRoleState(null);
    setPreviewSectorState(null);
    setAuthToken(null);
    setSessionUser(null);
    setAuthError(null);
    await refreshBootstrapStatus();
  }, [refreshBootstrapStatus]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const profile = useMemo<UserProfile | null>(() => {
    if (!sessionUser) return null;
    return {
      uid: sessionUser.uid,
      username: sessionUser.username,
      displayName: sessionUser.displayName,
      role: sessionUser.role,
      sector: sessionUser.sector,
      isPrimaryAdmin: sessionUser.isPrimaryAdmin,
      active: true,
      tenantId: TENANT_ID,
    };
  }, [sessionUser]);

  const isPrimaryAdmin = Boolean(sessionUser?.isPrimaryAdmin);
  const realRole: UserRole = profile?.role ?? 'visualizacao';
  const effectiveRole: UserRole =
    realRole === 'admin_pcp' && previewRole ? previewRole : realRole;
  const effectiveSector: ProductionSector | null =
    realRole === 'admin_pcp' && previewRole
      ? previewRole === 'producao'
        ? previewSector
        : null
      : resolveLinkedProductionSector(realRole, profile?.sector);
  const isSectorLeaderView = effectiveRole === 'producao' && effectiveSector !== null;

  const permissions = useMemo(() => {
    const base = ROLE_META[effectiveRole];
    return {
      ...base,
      // Exclusive access management permission strictly for Primary Admin (Amanda Zellner)
      canManageAccess: isPrimaryAdmin && !previewRole,
    };
  }, [effectiveRole, isPrimaryAdmin, previewRole]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: sessionUser,
      profile,
      authToken,
      isPrimaryAdmin,
      realRole,
      effectiveRole,
      effectiveSector,
      isSectorLeaderView,
      permissions,
      previewRole,
      previewSector,
      setPreviewRole: (r, sec = null) => {
        if (realRole !== 'admin_pcp') {
          setPreviewRoleState(null);
          setPreviewSectorState(null);
          return;
        }
        setPreviewRoleState(r);
        setPreviewSectorState(r === 'producao' ? sec ?? null : null);
      },
      availableUsers,
      needsAdminSetup,
      loading,
      authError,
      clearAuthError,
      refreshBootstrapStatus,
      loginWithCredentials,
      setupPrimaryAdmin,
      logout,
    }),
    [
      sessionUser,
      profile,
      authToken,
      isPrimaryAdmin,
      realRole,
      effectiveRole,
      effectiveSector,
      isSectorLeaderView,
      permissions,
      previewRole,
      previewSector,
      availableUsers,
      needsAdminSetup,
      loading,
      authError,
      clearAuthError,
      refreshBootstrapStatus,
      loginWithCredentials,
      setupPrimaryAdmin,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
