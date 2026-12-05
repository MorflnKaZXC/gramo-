import { useApp } from '../lib/store';
import { getJson, q } from './http';
import type { OnlineTrack, Provider } from './types';

// Apple iTunes Search API: открытый, без ключа. Даёт метаданные, жанр, обложки и 30-секундные превью.
const BASE = 'https://itunes.apple.com';
const country = () => (useApp.getState().settings.language === 'ru' ? 'RU' : 'US');

function map(r: any, rank = 0): OnlineTrack {
  return {
    source: 'itunes',
    id: String(r.trackId),
    title: r.trackName ?? '',
    artist: r.artistName ?? '',
    album: r.collectionName ?? '',
    durationMs: r.trackTimeMillis ?? 0,
    coverUrl: r.artworkUrl100 ? String(r.artworkUrl100).replace(/\/\d+x\d+bb\./, '/500x500bb.') : null,
    streamUrl: r.previewUrl || undefined,
    webUrl: r.trackViewUrl,
    genre: r.primaryGenreName || undefined,
    popularity: Math.max(0.2, 0.9 - rank * 0.05),
    canStream: !!r.previewUrl,
    previewOnly: true,
    canDownload: false,
  };
}

export const itunes: Provider = {
  id: 'itunes',
  name: 'Apple Music (превью)',
  requiresKey: false,
  keys: [],
  async search(query, limit) {
    const { data } = await getJson(
      `${BASE}/search?term=${q(query)}&media=music&entity=song&limit=${limit}&country=${country()}`,
    );
    return (data.results ?? []).filter((r: any) => r.trackId).map((r: any, i: number) => map(r, i));
  },
  async getTrack(id) {
    const { data } = await getJson(`${BASE}/lookup?id=${q(id)}&country=${country()}`, undefined, 3600);
    const r = data.results?.[0];
    return r ? map(r) : null;
  },
  async getStreamUrl(id) {
    const t = await this.getTrack(id);
    return t?.streamUrl ?? null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
