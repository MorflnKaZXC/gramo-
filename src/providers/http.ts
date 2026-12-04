import { api } from '../lib/api';
import { useApp } from '../lib/store';

export interface JsonResult<T> {
  data: T;
  stale: boolean;
}

/** GET + JSON через Rust (reqwest): без CORS, с кэшем в SQLite и откатом на кэш при отсутствии сети. */
export async function getJson<T = any>(
  url: string,
  headers?: Record<string, string>,
  ttlSecs = 600,
): Promise<JsonResult<T>> {
  try {
    const r = await api.httpGet(url, headers, ttlSecs);
    return { data: JSON.parse(r.body) as T, stale: r.stale };
  } catch (e) {
    throw new Error(typeof e === 'string' ? e : (e as Error).message);
  }
}

export const getKey = (name: string): string => (useApp.getState().settings.keys[name] ?? '').trim();

export function needKey(...names: string[]): string[] {
  const vals = names.map(getKey);
  if (vals.some((v) => !v)) throw new Error('need_key');
  return vals;
}

export const q = encodeURIComponent;
