import { useApp } from '../lib/store';
import type { Track } from '../lib/types';
import { hashStr } from '../lib/format';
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

/** Единый поиск: параллельно по всем включённым источникам, результаты чередуются между источниками. */
export async function searchAll(query: string, perProvider = 15): Promise<SearchOutcome> {
  const enabled = useApp.getState().settings.providers;
  const active = PROVIDERS.filter((p) => enabled[p.id]);
  const settled = await Promise.allSettled(
    active.map((p) =>
      Promise.race([
        p.search(query, perProvider),
        new Promise<OnlineTrack[]>((_, rej) => setTimeout(() => rej(new Error('offline: timeout')), 20000)),
      ]),
    ),
  );
  const lists: OnlineTrack[][] = [];
  const errors: SearchOutcome['errors'] = [];
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') lists.push(r.value);
    else errors.push({ id: active[i].id, name: active[i].name, message: String(r.reason?.message ?? r.reason) });
  });
  const tracks: OnlineTrack[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (l[i]) tracks.push(l[i]);
  const offline = active.length > 0 && errors.length === active.length && errors.every((e) => e.message.startsWith('offline'));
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
    durationMs: o.durationMs,
    coverUrl: o.coverUrl,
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
    durationMs: o.durationMs,
    coverUrl: o.coverUrl,
  };
}
