import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCurrentSession,
  signInWithPassword,
  signUpWithPassword,
  signOutFromSupabase,
  translateAuthError,
} from './auth';

test('translateAuthError maps common Supabase Auth errors to clear Spanish messages', () => {
  assert.equal(
    translateAuthError('Invalid login credentials'),
    'Correo o contraseña incorrectos.'
  );
  assert.equal(
    translateAuthError('Email not confirmed'),
    'Debes confirmar tu correo electrónico antes de iniciar sesión.'
  );
  assert.equal(
    translateAuthError('User already registered'),
    'Ya existe una cuenta registrada con ese correo.'
  );
  assert.equal(
    translateAuthError('Password should be at least 6 characters'),
    'La contraseña debe tener al menos 6 caracteres.'
  );
});

test('auth service fails gracefully without throwing when Supabase client is unconfigured', async () => {
  const sessionRes = await getCurrentSession();
  assert.equal(sessionRes.session, null);
  assert.equal(sessionRes.error, null);

  const loginRes = await signInWithPassword('demo@example.com', '123456');
  assert.equal(loginRes.ok, false);

  const signUpRes = await signUpWithPassword('demo@example.com', '123456');
  assert.equal(signUpRes.ok, false);

  const logoutRes = await signOutFromSupabase();
  assert.equal(logoutRes.ok, true);
});
