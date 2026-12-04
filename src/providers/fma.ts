import { getJson, needKey, q } from './http';
import type { OnlineTrack, Provider } from './types';

// Free Music Archive: используется публичный (legacy) JSON-API с ключом пользователя.
// Если FMA изменит/закроет API, источник можно отключить в настройках — остальные продолжат работать.
const BASE = 'https://freemusicarchive.org/api/get';

const dur = (s: string) => (s ?? '').split(':').reduce((a, b) => a * 60 + (parseFloat(b) || 0), 0) * 1000;
const permissive = (l?: string) => !!l && /creative commons|cc[ -]by|public domain/i.test(l);

function map(r: any): OnlineTrack {
  const url = r.track_url as string | undefined;
  const lic = r.license_title as string | undefined;
  return {
    source: 'fma',
    id: String(r.track_id),
    title: r.track_title ?? '',
    artist: r.artist_name ?? '',
    album: r.album_title ?? '',
    durationMs: dur(r.track_duration),
    coverUrl: r.track_image_file || r.album_image_file || null,
    streamUrl: url ? `${url.replace(/\/$/, '')}/download` : undefined,
    webUrl: url,
    license: lic,
    canStream: !!url,
    canDownload: !!url && permissive(lic),
  };
}

export const fma: Provider = {
  id: 'fma',
  name: 'Free Music Archive',
  requiresKey: true,
  keys: [{ field: 'fma', label: 'API key' }],
  async search(query, limit) {
    const [k] = needKey('fma');
    const { data } = await getJson(
      `${BASE}/tracks.json?api_key=${q(k)}&limit=${limit}&track_title=${q(query)}`,
    );
    return (data.dataset ?? []).map(map);
  },
  async getTrack(id) {
    const [k] = needKey('fma');
    const { data } = await getJson(`${BASE}/tracks.json?api_key=${q(k)}&track_id=${q(id)}`, undefined, 3600);
    return data.dataset?.[0] ? map(data.dataset[0]) : null;
  },
  async getStreamUrl(id) {
    return (await this.getTrack(id))?.streamUrl ?? null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
