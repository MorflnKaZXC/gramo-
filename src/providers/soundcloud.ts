import { getJson, getKey, needKey, q } from './http';
import type { OnlineTrack, Provider } from './types';

// SoundCloud: официальный API (api.soundcloud.com). Нужен OAuth access token приложения
// (client_credentials), который пользователь получает на developers.soundcloud.com.
// Играем только треки, которые API помечает как streamable; скачивание не предлагаем.
const BASE = 'https://api.soundcloud.com';
const auth = () => ({ Authorization: `OAuth ${getKey('soundcloud')}`, Accept: 'application/json' });

function map(r: any): OnlineTrack {
  const streamable = r.streamable !== false && r.access !== 'blocked' && r.access !== 'preview';
  return {
    source: 'soundcloud',
    id: String(r.id),
    title: r.title ?? '',
    artist: r.user?.username ?? '',
    album: '',
    durationMs: r.duration ?? 0,
    coverUrl: (r.artwork_url || r.user?.avatar_url || '').replace('-large', '-t500x500') || null,
    webUrl: r.permalink_url,
    license: r.license || undefined,
    genre: r.genre || undefined,
    popularity: Math.min(1, Math.log10(Number(r.playback_count || 0) + 1) / 7),
    canStream: streamable,
    canDownload: false,
  };
}

export const soundcloud: Provider = {
  id: 'soundcloud',
  name: 'SoundCloud',
  requiresKey: true,
  keys: [{ field: 'soundcloud', label: 'OAuth access token' }],
  async search(query, limit) {
    needKey('soundcloud');
    const { data } = await getJson(
      `${BASE}/tracks?q=${q(query)}&limit=${limit}&access=playable`,
      auth(),
    );
    return (Array.isArray(data) ? data : data.collection ?? []).map(map);
  },
  async getTrack(id) {
    needKey('soundcloud');
    const { data } = await getJson(`${BASE}/tracks/${q(id)}`, auth(), 3600);
    return data?.id ? map(data) : null;
  },
  async getStreamUrl(id) {
    needKey('soundcloud');
    // подписанные ссылки живут недолго — не кэшируем (ttl = 0)
    const { data } = await getJson(`${BASE}/tracks/${q(id)}/streams`, auth(), 0);
    return data.http_mp3_128_url ?? data.hls_mp3_128_url ?? null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
