import { getJson, q } from './http';
import type { OnlineTrack, Provider } from './types';

// Deezer public API: открытый поиск без ключа. Метаданные, обложки, рейтинг популярности, 30-секундные превью.
const BASE = 'https://api.deezer.com';

function map(r: any): OnlineTrack {
  return {
    source: 'deezer',
    id: String(r.id),
    title: r.title ?? '',
    artist: r.artist?.name ?? '',
    album: r.album?.title ?? '',
    durationMs: (r.duration ?? 0) * 1000,
    coverUrl: r.album?.cover_big ?? r.album?.cover_medium ?? null,
    streamUrl: r.preview || undefined,
    webUrl: r.link,
    popularity: Math.min(1, Math.log10(Number(r.rank || 0) + 1) / 6.2),
    canStream: !!r.preview,
    previewOnly: true,
    canDownload: false,
  };
}

export const deezer: Provider = {
  id: 'deezer',
  name: 'Deezer (превью)',
  requiresKey: false,
  keys: [],
  async search(query, limit) {
    const { data } = await getJson(`${BASE}/search?q=${q(query)}&limit=${limit}`);
    if (data.error) throw new Error(String(data.error.message ?? 'error'));
    return (data.data ?? []).filter((r: any) => r.type === 'track' || r.id).map(map);
  },
  async getTrack(id) {
    const { data } = await getJson(`${BASE}/track/${q(id)}`, undefined, 3600);
    return data && !data.error ? map(data) : null;
  },
  async getStreamUrl(id) {
    const t = await this.getTrack(id);
    return t?.streamUrl ?? null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
