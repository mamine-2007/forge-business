import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type SupabaseConfigIssue =
  | 'missing_url'
  | 'missing_key'
  | 'invalid_url'
  | 'secret_key_detected'
  | null;

export interface SupabaseConfigStatus {
  configured: boolean;
  issue: SupabaseConfigIssue;
  urlHost: string | null;
}

export interface SupabaseConnectionResult {
  ok: boolean;
  status: 'connected' | 'unconfigured' | 'invalid_config' | 'unauthorized' | 'network_error';
  message: string;
  latencyMs?: number;
  httpStatus?: number;
  hasActiveSession?: boolean;
}

const AUTH_STORAGE_KEY = 'forge_supabase_auth_v1';

export function validateSupabaseEnv(
  rawUrl?: string,
  rawKey?: string
): { url: string; key: string; status: SupabaseConfigStatus } {
  const url = (rawUrl ?? '').trim().replace(/\/+$/, '');
  const key = (rawKey ?? '').trim();

  if (!url) {
    return {
      url: '',
      key,
      status: { configured: false, issue: 'missing_url', urlHost: null },
    };
  }

  let parsedOrigin = '';
  let parsedHost: string | null = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        url: '',
        key,
        status: { configured: false, issue: 'invalid_url', urlHost: null },
      };
    }
    parsedOrigin = parsed.origin;
    parsedHost = parsed.host;
  } catch {
    return {
      url: '',
      key,
      status: { configured: false, issue: 'invalid_url', urlHost: null },
    };
  }

  if (!key) {
    return {
      url: parsedOrigin,
      key: '',
      status: { configured: false, issue: 'missing_key', urlHost: parsedHost },
    };
  }

  // Guardrail: never allow secret / service_role keys in the browser bundle.
  if (key.startsWith('sb_secret_') || /service_role/i.test(key)) {
    return {
      url: parsedOrigin,
      key: '',
      status: { configured: false, issue: 'secret_key_detected', urlHost: parsedHost },
    };
  }

  return {
    url: parsedOrigin,
    key,
    status: { configured: true, issue: null, urlHost: parsedHost },
  };
}

// Direct import.meta.env access is required so Vite statically replaces these at build time.
const rawSupabaseUrl: string | undefined =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_URL
    : undefined;
const rawSupabaseKey: string | undefined =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
    : undefined;

const validated = validateSupabaseEnv(rawSupabaseUrl, rawSupabaseKey);

export const isSupabaseConfigured: boolean = validated.status.configured;

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  return validated.status;
}

/**
 * Centralized Supabase client for FORGE Business.
 * Configured with persistent browser sessions and automatic token refresh.
 * Remains null when env vars are missing so localStorage demo mode continues working.
 */
export const supabase: SupabaseClient | null = validated.status.configured
  ? createClient(validated.url, validated.key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY,
        storage: typeof window !== 'undefined' ? window.localStorage : undefined,
      },
    })
  : null;

/**
 * Non-destructive technical connection check against Supabase Auth settings.
 * Does not create, read, update, or delete any database table or row.
 */
export async function checkSupabaseConnection(): Promise<SupabaseConnectionResult> {
  const { url, key, status } = validated;

  if (status.issue === 'missing_url' || status.issue === 'missing_key') {
    return {
      ok: false,
      status: 'unconfigured',
      message:
        status.issue === 'missing_url'
          ? 'Falta configurar VITE_SUPABASE_URL en las variables de entorno.'
          : 'Falta configurar VITE_SUPABASE_PUBLISHABLE_KEY en las variables de entorno.',
    };
  }

  if (status.issue === 'secret_key_detected') {
    return {
      ok: false,
      status: 'invalid_config',
      message:
        'Se detectó una clave secreta en el frontend. Sustitúyela por la Publishable Key pública.',
    };
  }

  if (!status.configured || !supabase) {
    return {
      ok: false,
      status: 'invalid_config',
      message: 'La URL de Supabase no es válida. Debe empezar por https://',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    const response = await fetch(`${url}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: key,
      },
      signal: controller.signal,
    });

    const elapsed = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
    );

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: 'unauthorized',
        httpStatus: response.status,
        latencyMs: elapsed,
        message: `Supabase respondió HTTP ${response.status}: revisa que la Publishable Key sea correcta.`,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: 'network_error',
        httpStatus: response.status,
        latencyMs: elapsed,
        message: `No se pudo validar el proyecto (HTTP ${response.status}).`,
      };
    }

    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      return {
        ok: false,
        status: 'network_error',
        httpStatus: response.status,
        latencyMs: elapsed,
        message: `Conexión establecida, pero falló la lectura de sesión: ${sessionError.message}`,
      };
    }

    return {
      ok: true,
      status: 'connected',
      httpStatus: response.status,
      latencyMs: elapsed,
      hasActiveSession: Boolean(sessionData.session),
      message: `Conexión verificada con ${status.urlHost} (${elapsed} ms).`,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 'network_error',
      message: isAbort
        ? 'Tiempo de espera agotado al contactar con Supabase.'
        : 'Error de red al conectar con Supabase. Revisa la URL y el acceso CORS.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
