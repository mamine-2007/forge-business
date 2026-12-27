import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import type {
  SaasCompany,
  SaasMembership,
  SaasProfile,
  SaasRoleKey,
} from '../types/saas';
import { isSupabaseConfigured } from '../services/supabase';
import {
  getCurrentSession,
  sendPasswordResetEmail,
  signInWithPassword,
  signOutFromSupabase,
  signUpWithPassword,
  subscribeToAuthState,
  type AuthActionResult,
} from '../services/auth';
import { fetchMyProfile, updateMyProfile } from '../services/profiles';
import { fetchMyCompanies } from '../services/companies';
import { fetchMyMemberships } from '../services/memberships';
import { fetchMyEffectivePermissions, hasEffectivePermission } from '../services/permissions';

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  error: string | null;
  // Phase 1 SaaS identity state (real Supabase rows only)
  saasLoading: boolean;
  saasSchemaReady: boolean | null;
  saasMessage: string | null;
  profile: SaasProfile | null;
  memberships: SaasMembership[];
  companies: SaasCompany[];
  activeCompany: SaasCompany | null;
  activeMembership: SaasMembership | null;
  activeRole: SaasRoleKey | null;
  effectivePermissions: string[];
  hasPermission: (permissionKey: string) => boolean;
  refreshSaasContext: () => Promise<void>;
  selectActiveCompany: (companyId: string) => Promise<{ ok: boolean; error?: string }>;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (email: string, password: string, fullName?: string) => Promise<AuthActionResult>;
  resetPassword: (email: string) => Promise<AuthActionResult>;
  signOut: () => Promise<AuthActionResult>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  const [saasLoading, setSaasLoading] = useState(false);
  const [saasSchemaReady, setSaasSchemaReady] = useState<boolean | null>(null);
  const [saasMessage, setSaasMessage] = useState<string | null>(null);
  const [profile, setProfile] = useState<SaasProfile | null>(null);
  const [memberships, setMemberships] = useState<SaasMembership[]>([]);
  const [companies, setCompanies] = useState<SaasCompany[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [effectivePermissions, setEffectivePermissions] = useState<string[]>([]);

  const clearSaasState = useCallback(() => {
    setProfile(null);
    setMemberships([]);
    setCompanies([]);
    setActiveCompanyId(null);
    setEffectivePermissions([]);
    setSaasSchemaReady(null);
    setSaasMessage(null);
  }, []);

  const loadSaasForUser = useCallback(async (userId: string) => {
    setSaasLoading(true);
    setSaasMessage(null);

    const [profileRes, membershipsRes, companiesRes] = await Promise.all([
      fetchMyProfile(userId),
      fetchMyMemberships(userId),
      fetchMyCompanies(),
    ]);

    if (profileRes.schemaMissing || membershipsRes.schemaMissing || companiesRes.schemaMissing) {
      setSaasSchemaReady(false);
      setSaasMessage(
        'Las tablas SQL de la Fase 1 aún no están ejecutadas en Supabase. Ejecuta /supabase/migrations para activar empresas y roles reales.'
      );
      setProfile(null);
      setMemberships([]);
      setCompanies([]);
      setActiveCompanyId(null);
      setEffectivePermissions([]);
      setSaasLoading(false);
      return;
    }

    if (!profileRes.ok || !membershipsRes.ok || !companiesRes.ok) {
      setSaasSchemaReady(true);
      setSaasMessage(profileRes.error || membershipsRes.error || companiesRes.error || null);
      setSaasLoading(false);
      return;
    }

    const nextProfile = profileRes.data ?? null;
    const nextMemberships = membershipsRes.data ?? [];
    const nextCompanies = companiesRes.data ?? [];

    setSaasSchemaReady(true);
    setProfile(nextProfile);
    setMemberships(nextMemberships);
    setCompanies(nextCompanies);

    const preferredId = nextProfile?.activeCompanyId;
    const validPreferred =
      preferredId && nextCompanies.some((c) => c.id === preferredId) ? preferredId : null;
    const resolvedCompanyId = validPreferred ?? nextCompanies[0]?.id ?? null;
    setActiveCompanyId(resolvedCompanyId);

    if (resolvedCompanyId) {
      const permsRes = await fetchMyEffectivePermissions(resolvedCompanyId);
      setEffectivePermissions(permsRes.ok ? permsRes.data ?? [] : []);
    } else {
      setEffectivePermissions([]);
    }

    setSaasLoading(false);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    let active = true;
    getCurrentSession().then(({ session: initialSession, error: initialError }) => {
      if (!active) return;
      setSession(initialSession);
      setError(initialError);
      setLoading(false);
      if (initialSession?.user?.id) {
        void loadSaasForUser(initialSession.user.id);
      } else {
        clearSaasState();
      }
    });

    const unsubscribe = subscribeToAuthState((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setError(null);
      setLoading(false);
      if (nextSession?.user?.id) {
        void loadSaasForUser(nextSession.user.id);
      } else {
        clearSaasState();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [clearSaasState, loadSaasForUser]);

  const user = session?.user ?? null;

  const refreshSaasContext = useCallback(async () => {
    if (!user?.id) {
      clearSaasState();
      return;
    }
    await loadSaasForUser(user.id);
  }, [clearSaasState, loadSaasForUser, user?.id]);

  const selectActiveCompany = useCallback(
    async (companyId: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user?.id) return { ok: false, error: 'Debes iniciar sesión.' };
      const updateRes = await updateMyProfile(user.id, { activeCompanyId: companyId });
      if (!updateRes.ok) {
        return { ok: false, error: updateRes.error };
      }
      setProfile(updateRes.data ?? null);
      setActiveCompanyId(companyId);
      const permsRes = await fetchMyEffectivePermissions(companyId);
      setEffectivePermissions(permsRes.ok ? permsRes.data ?? [] : []);
      return { ok: true };
    },
    [user?.id]
  );

  const activeCompany =
    activeCompanyId ? companies.find((c) => c.id === activeCompanyId) ?? null : null;

  const activeMembership =
    activeCompany
      ? memberships.find(
          (m) => m.companyId === activeCompany.id && m.membershipStatus === 'active'
        ) ?? null
      : null;

  const activeRole: SaasRoleKey | null = activeMembership?.roleKey ?? null;

  const hasPermission = useCallback(
    (permissionKey: string) => hasEffectivePermission(effectivePermissions, permissionKey),
    [effectivePermissions]
  );

  const value: AuthContextValue = {
    configured: isSupabaseConfigured,
    loading,
    session,
    user,
    error,
    saasLoading,
    saasSchemaReady,
    saasMessage,
    profile,
    memberships,
    companies,
    activeCompany,
    activeMembership,
    activeRole,
    effectivePermissions,
    hasPermission,
    refreshSaasContext,
    selectActiveCompany,
    signIn: signInWithPassword,
    signUp: signUpWithPassword,
    resetPassword: sendPasswordResetEmail,
    signOut: signOutFromSupabase,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider.');
  }
  return ctx;
}
