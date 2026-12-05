import { hashStr } from '../lib/format';
import { useApp } from '../lib/store';
import { dupKey, expandQuery, rankScore } from '../lib/text';
import type { Track } from '../lib/types';
import { archive } from './archive';
import { audius } from './audius';
import { deezer } from './deezer';
import { fma } from './fma';
import { itunes } from './itunes';
import { jamendo } from './jamendo';
import { soundcloud } from './soundcloud';
import type { OnlineTrack, Provider } from './types';
import { youtube } from './youtube';

export type { OnlineTrack, Provider } from './types';

/** Реестр источников. Новый источник = реализовать Provider и добавить сюда. */
export const PROVIDERS: Provider[] = [itunes, deezer, audius, archive, youtube, jamendo, soundcloud, fma];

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
  const settings = useApp.getState().settings;
  const enabled = settings.providers;
  // источники, которым нужен ключ, а ключа нет, просто пропускаем (без ошибок в выдаче)
  const active = PROVIDERS.filter((p) => enabled[p.id] && (!p.requiresKey || p.keys.every((k) => (settings.keys[k.field] ?? '').trim())));
  const variants = expandQuery(query);

  const all: OnlineTrack[] = [];
  const errors: SearchOutcome['errors'] = [];
  const seenIds = new Set<string>();
  const failed = new Set<string>();

  const run = async (q: string, list: Provider[]) => {
    const settled = await Promise.allSettled(list.map((p) => withTimeout(p, q, perProvider, timeoutMs, signal)));
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        r.value.forEach((o, idx) => {
          const key = `${o.source}:${o.id}`;
          if (seenIds.has(key)) return;
          seenIds.add(key);
          // треки, которые нельзя проиграть в плеере (YouTube), чуть ниже: в выдаче сначала то, что можно слушать
          o.score = Math.max(rankScore(o, query), rankScore(o, q)) - idx * 0.05 - (o.canStream ? 0 : 8);
          all.push(o);
        });
      } else if (!failed.has(list[i].id)) {
        failed.add(list[i].id);
        errors.push({ id: list[i].id, name: list[i].name, message: String(r.reason?.message ?? r.reason) });
      }
    });
  };

  // 1) основной запрос по всем источникам параллельно
  await run(variants[0], active);
  // 2) если результаты слабые — пробуем другие написания запроса (слитное «минус18», раскладка)
  const best = Math.max(0, ...all.map((o) => o.score ?? 0));
  if (variants.length > 1 && (all.length < 5 || best < 70)) {
    const healthy = active.filter((p) => !failed.has(p.id));
    for (const v of variants.slice(1)) await run(v, healthy);
  }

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
