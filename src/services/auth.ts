import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { supabase } from './supabase';

export interface AuthActionResult {
  ok: boolean;
  message: string;
  user?: User | null;
}

export function translateAuthError(rawMessage: string): string {
  const msg = rawMessage.toLowerCase();
  if (msg.includes('invalid login credentials')) {
    return 'Correo o contraseña incorrectos.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Debes confirmar tu correo electrónico antes de iniciar sesión.';
  }
  if (msg.includes('user already registered')) {
    return 'Ya existe una cuenta registrada con ese correo.';
  }
  if (msg.includes('password should be at least')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Demasiados intentos seguidos. Espera un momento antes de volver a probar.';
  }
  if (msg.includes('invalid email') || msg.includes('unable to validate email')) {
    return 'El formato del correo electrónico no es válido.';
  }
  return rawMessage || 'No se pudo completar la operación de autenticación.';
}

export async function getCurrentSession(): Promise<{
  session: Session | null;
  error: string | null;
}> {
  if (!supabase) return { session: null, error: null };
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    return { session: null, error: translateAuthError(error.message) };
  }
  return { session: data.session, error: null };
}

export function subscribeToAuthState(
  callback: (event: AuthChangeEvent, session: Session | null) => void
): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange(callback);
  return () => {
    data.subscription.unsubscribe();
  };
}

export async function signInWithPassword(
  email: string,
  password: string
): Promise<AuthActionResult> {
  if (!supabase) {
    return {
      ok: false,
      message: 'Supabase no está configurado en este entorno.',
    };
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    return { ok: false, message: translateAuthError(error.message) };
  }
  return {
    ok: true,
    user: data.user,
    message: 'Sesión iniciada correctamente.',
  };
}

export async function signUpWithPassword(
  email: string,
  password: string,
  fullName?: string
): Promise<AuthActionResult> {
  if (!supabase) {
    return {
      ok: false,
      message: 'Supabase no está configurado en este entorno.',
    };
  }
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: fullName?.trim()
      ? { data: { full_name: fullName.trim() } }
      : undefined,
  });
  if (error) {
    return { ok: false, message: translateAuthError(error.message) };
  }
  const needsEmailConfirmation = !data.session;
  return {
    ok: true,
    user: data.user,
    message: needsEmailConfirmation
      ? 'Cuenta creada. Revisa tu correo para confirmar el acceso.'
      : 'Cuenta creada y sesión iniciada.',
  };
}

export async function sendPasswordResetEmail(email: string): Promise<AuthActionResult> {
  if (!supabase) {
    return {
      ok: false,
      message: 'Supabase no está configurado en este entorno.',
    };
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) {
    return { ok: false, message: translateAuthError(error.message) };
  }
  return {
    ok: true,
    message: 'Si el correo existe, recibirás un enlace para restablecer la contraseña.',
  };
}

export async function signOutFromSupabase(): Promise<AuthActionResult> {
  if (!supabase) {
    return { ok: true, message: 'No había una sesión remota activa.' };
  }
  const { error } = await supabase.auth.signOut();
  if (error) {
    return { ok: false, message: translateAuthError(error.message) };
  }
  return { ok: true, message: 'Sesión cerrada correctamente.' };
}
