import { getJson, needKey, q } from './http';
import type { OnlineTrack, Provider } from './types';

const BASE = 'https://api.jamendo.com/v3.0';

const pop = (n: unknown) => Math.min(1, Math.log10(Number(n || 0) + 1) / 7);

function map(r: any): OnlineTrack {
  const dl = !!r.audiodownload_allowed && !!r.audiodownload;
  return {
    source: 'jamendo',
    id: String(r.id),
    title: r.name ?? '',
    artist: r.artist_name ?? '',
    album: r.album_name ?? '',
    durationMs: (r.duration ?? 0) * 1000,
    coverUrl: r.image || r.album_image || null,
    streamUrl: r.audio || undefined,
    downloadUrl: dl ? r.audiodownload : undefined,
    webUrl: r.shareurl,
    license: r.license_ccurl || undefined,
    genre: r.musicinfo?.tags?.genres?.[0] || undefined,
    popularity: pop(r.stats?.rate_listened_total),
    canStream: !!r.audio,
    canDownload: dl,
  };
}

export const jamendo: Provider = {
  id: 'jamendo',
  name: 'Jamendo',
  requiresKey: true,
  keys: [{ field: 'jamendo', label: 'Client ID' }],
  async search(query, limit) {
    const [k] = needKey('jamendo');
    const { data } = await getJson(
      `${BASE}/tracks/?client_id=${q(k)}&format=json&limit=${limit}&search=${q(query)}&imagesize=300&audioformat=mp32&include=musicinfo+stats`,
    );
    return (data.results ?? []).map(map);
  },
  async getTrack(id) {
    const [k] = needKey('jamendo');
    const { data } = await getJson(
      `${BASE}/tracks/?client_id=${q(k)}&format=json&id=${q(id)}&imagesize=300&audioformat=mp32`,
      undefined,
      3600,
    );
    return data.results?.[0] ? map(data.results[0]) : null;
  },
  async getStreamUrl(id) {
    return (await this.getTrack(id))?.streamUrl ?? null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
