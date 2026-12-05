import { getJson, q } from './http';
import type { OnlineTrack, Provider } from './types';

const BASE = 'https://api.audius.co/v1';
const APP = 'Gramo';

function map(r: any): OnlineTrack {
  return {
    source: 'audius',
    id: String(r.id),
    title: r.title ?? '',
    artist: r.user?.name ?? '',
    album: '',
    durationMs: (r.duration ?? 0) * 1000,
    coverUrl: r.artwork?.['480x480'] ?? r.artwork?.['150x150'] ?? null,
    streamUrl: `${BASE}/tracks/${r.id}/stream?app_name=${APP}`,
    webUrl: r.permalink ? `https://audius.co${r.permalink}` : undefined,
    license: r.license || undefined,
    genre: r.genre || undefined,
    popularity: Math.min(1, Math.log10(Number(r.play_count || 0) + 1) / 7),
    canStream: r.is_streamable !== false,
    canDownload: false, // Audius разрешает скачивание только самим артистам/по их настройкам — не предлагаем
  };
}

export const audius: Provider = {
  id: 'audius',
  name: 'Audius',
  requiresKey: false,
  keys: [],
  async search(query, limit) {
    const { data } = await getJson(`${BASE}/tracks/search?query=${q(query)}&limit=${limit}&app_name=${APP}`);
    return (data.data ?? []).map(map);
  },
  async getTrack(id) {
    const { data } = await getJson(`${BASE}/tracks/${q(id)}?app_name=${APP}`, undefined, 3600);
    return data.data ? map(data.data) : null;
  },
  async getStreamUrl(id) {
    return `${BASE}/tracks/${q(id)}/stream?app_name=${APP}`;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
