import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSupabaseConnection, validateSupabaseEnv } from './supabase';

test('validateSupabaseEnv flags missing URL and missing Publishable Key cleanly', () => {
  const noUrl = validateSupabaseEnv('', 'sb_publishable_demo');
  assert.equal(noUrl.status.configured, false);
  assert.equal(noUrl.status.issue, 'missing_url');

  const noKey = validateSupabaseEnv('https://example.supabase.co', '');
  assert.equal(noKey.status.configured, false);
  assert.equal(noKey.status.issue, 'missing_key');
  assert.equal(noKey.status.urlHost, 'example.supabase.co');
});

test('validateSupabaseEnv rejects invalid URL protocols and secret/service_role keys', () => {
  const badUrl = validateSupabaseEnv('ftp://example.supabase.co', 'sb_publishable_demo');
  assert.equal(badUrl.status.configured, false);
  assert.equal(badUrl.status.issue, 'invalid_url');

  const secretKey = validateSupabaseEnv('https://example.supabase.co', 'sb_secret_abcdef');
  assert.equal(secretKey.status.configured, false);
  assert.equal(secretKey.status.issue, 'secret_key_detected');

  const serviceRole = validateSupabaseEnv('https://example.supabase.co', 'ey_service_role_token');
  assert.equal(serviceRole.status.configured, false);
  assert.equal(serviceRole.status.issue, 'secret_key_detected');
});

test('validateSupabaseEnv accepts valid https Supabase URL and trims trailing slashes', () => {
  const ok = validateSupabaseEnv('  https://abcxyz.supabase.co///  ', '  sb_publishable_12345  ');
  assert.equal(ok.status.configured, true);
  assert.equal(ok.status.issue, null);
  assert.equal(ok.url, 'https://abcxyz.supabase.co');
  assert.equal(ok.key, 'sb_publishable_12345');
  assert.equal(ok.status.urlHost, 'abcxyz.supabase.co');
});

test('validateSupabaseEnv normalizes accidental subpaths like /rest/v1 to project origin', () => {
  const normalized = validateSupabaseEnv(
    'https://example.supabase.co/rest/v1/',
    'sb_publishable_12345'
  );
  assert.equal(normalized.status.configured, true);
  assert.equal(normalized.status.issue, null);
  assert.equal(normalized.url, 'https://example.supabase.co');
  assert.equal(normalized.status.urlHost, 'example.supabase.co');

  const authSubpath = validateSupabaseEnv(
    'https://example.supabase.co/auth/v1',
    'sb_publishable_12345'
  );
  assert.equal(authSubpath.url, 'https://example.supabase.co');
});

test('checkSupabaseConnection returns unconfigured gracefully when env vars are absent', async () => {
  const res = await checkSupabaseConnection();
  assert.equal(res.ok, false);
  assert.equal(res.status, 'unconfigured');
});
