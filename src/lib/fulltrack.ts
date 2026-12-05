import { YT_PREFIX } from './engine';
import { rankScore } from './text';
import type { Track } from './types';
import { youtube } from '../providers/youtube';

const cache = new Map<string, string | null>();

/**
 * Для трека из каталога с 30-секундным превью (iTunes, Deezer) ищет полную версию на YouTube:
 * совпадение исполнителя и названия + близкая длительность. Возвращает src для встроенного плеера или null.
 */
export async function resolveFullTrack(t: Track): Promise<string | null> {
  const key = `${t.artist}|${t.title}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  let result: string | null = null;
  try {
    const found = await youtube.search(`${t.artist} ${t.title}`.trim(), 10);
    let best: { id: string; score: number } | null = null;
    for (const o of found) {
      let score = rankScore({ title: o.title, artist: o.artist, album: '' }, `${t.artist} ${t.title}`);
      if (t.durationMs && o.durationMs) {
        const diff = Math.abs(t.durationMs - o.durationMs);
        if (diff > Math.max(12_000, t.durationMs * 0.12)) continue; // другая версия (ремикс, концерт, сборник)
        score += 15 - Math.min(15, diff / 2000);
      }
      if (score >= 75 && (!best || score > best.score)) best = { id: o.id, score };
    }
    if (best) result = YT_PREFIX + best.id;
  } catch {
    result = null;
  }
  if (result) cache.set(key, result);
  return result;
}
