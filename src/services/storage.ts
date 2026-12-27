import type { ForgeWorkspaceState } from '../types/forge';
import { createSeedState } from '../data/seedData';

const STORAGE_KEY = 'forge_erp_workspace_v1';

/**
 * Persistence adapter using localStorage for demo mode.
 * Designed so Supabase Auth + PostgreSQL + Storage repositories
 * can replace loadWorkspaceState / saveWorkspaceState without changing UI modules.
 */
export function loadWorkspaceState(): ForgeWorkspaceState {
  if (typeof window === 'undefined') {
    return createSeedState();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createSeedState();
    const parsed = JSON.parse(raw) as Partial<ForgeWorkspaceState>;
    if (!parsed || !Array.isArray(parsed.clients) || !Array.isArray(parsed.projects)) {
      return createSeedState();
    }
    const seed = createSeedState();
    return {
      ...seed,
      ...parsed,
      companies: parsed.companies?.length ? parsed.companies : seed.companies,
      aiHistory: parsed.aiHistory?.length ? parsed.aiHistory : seed.aiHistory,
    };
  } catch {
    return createSeedState();
  }
}

export function saveWorkspaceState(state: ForgeWorkspaceState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors gracefully in demo mode
  }
}

export function resetWorkspaceState(): ForgeWorkspaceState {
  const fresh = createSeedState();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  return fresh;
}
