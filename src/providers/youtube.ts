import { getJson, needKey, q } from './http';
import type { OnlineTrack, Provider } from './types';

// YouTube / YouTube Music: только официальный Data API v3 (поиск и метаданные).
// Условия YouTube не разрешают извлекать аудиопоток, поэтому canStream = false:
// трек открывается на сайте источника в браузере.
const BASE = 'https://www.googleapis.com/youtube/v3';

const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function map(r: any): OnlineTrack {
  const id = typeof r.id === 'string' ? r.id : r.id?.videoId;
  const sn = r.snippet ?? {};
  return {
    source: 'youtube',
    id: String(id),
    title: decode(sn.title ?? ''),
    artist: decode((sn.channelTitle ?? '').replace(/ - Topic$/, '')),
    album: '',
    durationMs: 0,
    coverUrl: sn.thumbnails?.high?.url ?? sn.thumbnails?.medium?.url ?? null,
    webUrl: `https://music.youtube.com/watch?v=${id}`,
    canStream: false,
    canDownload: false,
  };
}

export const youtube: Provider = {
  id: 'youtube',
  name: 'YouTube Music',
  requiresKey: true,
  keys: [{ field: 'youtube', label: 'YouTube Data API key' }],
  async search(query, limit) {
    const [k] = needKey('youtube');
    const { data } = await getJson(
      `${BASE}/search?part=snippet&type=video&videoCategoryId=10&maxResults=${limit}&q=${q(query)}&key=${q(k)}`,
    );
    return (data.items ?? []).map(map);
  },
  async getTrack(id) {
    const [k] = needKey('youtube');
    const { data } = await getJson(`${BASE}/videos?part=snippet&id=${q(id)}&key=${q(k)}`, undefined, 3600);
    return data.items?.[0] ? map(data.items[0]) : null;
  },
  async getStreamUrl() {
    return null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
