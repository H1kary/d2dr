export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let cached: Fetcher | null = null;

/**
 * Inside the desktop app requests go through the Tauri http plugin (no CORS, custom User-Agent);
 * in a browser (dev, e2e) the regular fetch is used and STRATZ goes through the Vite proxy.
 */
export async function getFetcher(): Promise<Fetcher> {
  if (cached) return cached;
  if (isTauri()) {
    const mod = await import('@tauri-apps/plugin-http');
    cached = mod.fetch as Fetcher;
  } else {
    cached = globalThis.fetch.bind(globalThis);
  }
  return cached;
}

export const stratzUrl = (): string => (isTauri() ? 'https://api.stratz.com/graphql' : '/proxy/stratz/graphql');
export const OPENDOTA_URL = 'https://api.opendota.com/api';

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
