import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  TENANT_ID,
} from '../firebase';
import {
  emailToSlug,
  ROLE_META,
  truncateStr,
  type RoleDirectoryEntry,
  type UserProfile,
  type UserRole,
} from '../types/pcp';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  realRole: UserRole;
  effectiveRole: UserRole;
  permissions: (typeof ROLE_META)[UserRole];
  previewRole: UserRole | null;
  setPreviewRole: (role: UserRole | null) => void;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      if (!firebaseUser) {
        setUser(null);
        setProfile(null);
        setPreviewRole(null);
        setLoading(false);
        return;
      }

      setUser(firebaseUser);
      setAuthError(null);

      try {
        const uid = firebaseUser.uid;
        const email = (firebaseUser.email || '').trim().toLowerCase();
        const displayName = truncateStr(
          firebaseUser.displayName || email.split('@')[0] || 'Usuário',
          120,
        );
        const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL && firebaseUser.emailVerified;

        // 1. Check or bootstrap user_profiles/{uid}
        const profileRef = doc(db, 'user_profiles', uid);
        let profileSnap;
        try {
          profileSnap = await getDoc(profileRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `user_profiles/${uid}`);
        }

        if (!profileSnap.exists()) {
          let assignedRole: UserRole = isBootstrapped ? 'admin_pcp' : 'visualizacao';
          let assignedSector = isBootstrapped ? 'PCP' : 'Consulta';

          // Check Admin-managed pre-authorized role_directory/{emailSlug}
          if (!isBootstrapped && email) {
            const slug = emailToSlug(email);
            try {
              const dirSnap = await getDoc(doc(db, 'role_directory', slug));
              if (dirSnap.exists()) {
                const dirData = dirSnap.data() as RoleDirectoryEntry;
                assignedRole = dirData.role;
                assignedSector = dirData.sector || ROLE_META[dirData.role].sector;
              }
            } catch {
              // Not pre-authorized in role_directory — default to visualizacao
            }
          }

          try {
            await setDoc(profileRef, {
              uid,
              displayName,
              role: assignedRole,
              sector: truncateStr(assignedSector, 64),
              active: true,
              tenantId: TENANT_ID,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `user_profiles/${uid}`);
          }

          if (assignedRole === 'admin_pcp') {
            try {
              const adminRef = doc(db, 'admins', uid);
              const adminSnap = await getDoc(adminRef);
              if (!adminSnap.exists()) {
                await setDoc(adminRef, {
                  uid,
                  displayName,
                  grantedBy: uid,
                  createdAt: serverTimestamp(),
                });
              }
            } catch (err) {
              handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
            }
          }
        } else if (isBootstrapped) {
          // Ensure bootstrapped admin has admins/{uid} record
          try {
            const adminRef = doc(db, 'admins', uid);
            const adminSnap = await getDoc(adminRef);
            if (!adminSnap.exists()) {
              await setDoc(adminRef, {
                uid,
                displayName,
                grantedBy: uid,
                createdAt: serverTimestamp(),
              });
            }
          } catch {
            // Non-blocking if already exists
          }
        }

        // 2. Store isolated PII email in user_private/{uid}
        if (email) {
          try {
            await setDoc(
              doc(db, 'user_private', uid),
              {
                uid,
                email: truncateStr(email, 254),
                updatedAt: serverTimestamp(),
              },
              { merge: false },
            );
          } catch {
            // Non-fatal if unchanged
          }
        }

        // 3. Subscribe live to user_profiles/{uid}
        unsubProfile = onSnapshot(
          profileRef,
          (snap) => {
            if (snap.exists()) {
              setProfile(snap.data() as UserProfile);
            }
            setLoading(false);
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, `user_profiles/${uid}`);
          },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao inicializar sessão.';
        setAuthError(msg);
        setLoading(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        return;
      }
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a autenticação com Google.',
      );
    }
  };

  const logout = async () => {
    setPreviewRole(null);
    await signOut(auth);
  };

  const realRole: UserRole = profile?.role ?? 'visualizacao';
  const effectiveRole: UserRole =
    realRole === 'admin_pcp' && previewRole ? previewRole : realRole;
  const permissions = ROLE_META[effectiveRole];

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      realRole,
      effectiveRole,
      permissions,
      previewRole,
      setPreviewRole: (r) => setPreviewRole(realRole === 'admin_pcp' ? r : null),
      loading,
      authError,
      signInWithGoogle,
      logout,
    }),
    [user, profile, realRole, effectiveRole, permissions, previewRole, loading, authError],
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
