import { hashStr } from '../lib/format';
import { useApp } from '../lib/store';
import { dupKey, rankScore } from '../lib/text';
import type { Track } from '../lib/types';
import { archive } from './archive';
import { audius } from './audius';
import { fma } from './fma';
import { jamendo } from './jamendo';
import { soundcloud } from './soundcloud';
import type { OnlineTrack, Provider } from './types';
import { youtube } from './youtube';

export type { OnlineTrack, Provider } from './types';

/** Реестр источников. Новый источник = реализовать Provider и добавить сюда. */
export const PROVIDERS: Provider[] = [jamendo, audius, archive, fma, soundcloud, youtube];

export const getProvider = (id: string) => PROVIDERS.find((p) => p.id === id);

export interface SearchOutcome {
  tracks: OnlineTrack[];
  errors: { id: string; name: string; message: string }[];
  offline: boolean;
  ran: number;
}

export interface SearchOpts {
  perProvider?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function withTimeout(p: Provider, query: string, limit: number, ms: number, signal?: AbortSignal) {
  return new Promise<OnlineTrack[]>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'));
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new DOMException('aborted', 'AbortError')));
    const timer = setTimeout(() => finish(() => reject(new Error('timeout'))), ms);
    signal?.addEventListener('abort', onAbort, { once: true });
    p.search(query, limit).then(
      (r) => finish(() => resolve(r)),
      (e) => finish(() => reject(e)),
    );
  });
}

/** Объединяет дубликаты из разных источников в один результат (источники остаются в alsoFrom). */
function mergeDuplicates(list: OnlineTrack[]): OnlineTrack[] {
  const groups = new Map<string, OnlineTrack[]>();
  for (const o of list) {
    const key = dupKey(o.artist, o.title);
    const g = groups.get(key);
    if (g) g.push(o);
    else groups.set(key, [o]);
  }
  const out: OnlineTrack[] = [];
  for (const g of groups.values()) {
    if (g.length === 1) {
      out.push(g[0]);
      continue;
    }
    const sorted = g.slice().sort((a, b) => Number(b.canStream) - Number(a.canStream) || (b.score ?? 0) - (a.score ?? 0));
    const [primary, ...rest] = sorted;
    const seen = new Set([primary.source]);
    const also = rest.filter((r) => !seen.has(r.source) && seen.add(r.source));
    out.push({
      ...primary,
      alsoFrom: also,
      coverUrl: primary.coverUrl ?? also.find((x) => x.coverUrl)?.coverUrl ?? null,
      genre: primary.genre ?? also.find((x) => x.genre)?.genre,
      score: Math.max(...g.map((x) => x.score ?? 0)),
    });
  }
  return out;
}

/**
 * Единый поиск: параллельно по всем включённым источникам, у каждого таймаут,
 * устаревший запрос отменяется через AbortSignal. Результаты ранжируются и объединяются.
 */
export async function searchAll(query: string, opts: SearchOpts = {}): Promise<SearchOutcome> {
  const { perProvider = 15, signal, timeoutMs = 8000 } = opts;
  const enabled = useApp.getState().settings.providers;
  const active = PROVIDERS.filter((p) => enabled[p.id]);
  const settled = await Promise.allSettled(active.map((p) => withTimeout(p, query, perProvider, timeoutMs, signal)));
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');

  const all: OnlineTrack[] = [];
  const errors: SearchOutcome['errors'] = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      r.value.forEach((o, idx) => {
        o.score = rankScore(o, query) - idx * 0.05;
        all.push(o);
      });
    } else {
      errors.push({ id: active[i].id, name: active[i].name, message: String(r.reason?.message ?? r.reason) });
    }
  });
  const tracks = mergeDuplicates(all).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const offline =
    active.length > 0 && errors.length === active.length && errors.every((e) => e.message.startsWith('offline'));
  return { tracks, errors, offline, ran: active.length };
}

/** Превращает онлайн-результат во временный Track (id < 0), пригодный для плеера. */
export function onlineToTrack(o: OnlineTrack): Track {
  const path = `${o.source}:${o.id}`;
  return {
    id: -1 - hashStr(path),
    path,
    source: o.source,
    remoteId: o.id,
    title: o.title,
    artist: o.artist,
    album: o.album,
    genre: o.genre ?? '',
    durationMs: o.durationMs,
    coverUrl: o.coverUrl,
    webUrl: o.webUrl ?? null,
    favorite: false,
    addedAt: 0,
    streamUrl: o.streamUrl,
  };
}

export function trackMeta(o: OnlineTrack) {
  return {
    source: o.source,
    remoteId: o.id,
    title: o.title,
    artist: o.artist,
    album: o.album,
    genre: o.genre ?? null,
    durationMs: o.durationMs,
    coverUrl: o.coverUrl,
    webUrl: o.webUrl ?? null,
  };
}
