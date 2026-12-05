import { getJson, getKey, q } from './http';
import { api } from '../lib/api';
import type { OnlineTrack, Provider } from './types';

// YouTube: без ключа — обычная поисковая выдача сайта (только метаданные и ссылки), с ключом — официальный Data API v3.
// Условия YouTube не разрешают извлекать аудиопоток, поэтому canStream = false: трек открывается на сайте в браузере.
const BASE = 'https://www.googleapis.com/youtube/v3';

const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** «Исполнитель - Название (Official Video)» → отдельные поля, лишние пометки убираются. */
function splitTitle(raw: string, channel: string): { artist: string; title: string } {
  const clean = decode(raw)
    .replace(/[([](?:official|officiall?|video|audio|lyrics?|lyric video|клип|премьера|hd|4k|visualizer|music video|текст)[^)\]]*[)\]]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const m = /^(.{1,80}?)\s+[-–—]\s+(.+)$/.exec(clean);
  const ch = decode(channel).replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: ch, title: clean };
}

function mapApi(r: any): OnlineTrack {
  const id = typeof r.id === 'string' ? r.id : r.id?.videoId;
  const sn = r.snippet ?? {};
  const { artist, title } = splitTitle(sn.title ?? '', sn.channelTitle ?? '');
  return {
    source: 'youtube',
    id: String(id),
    title,
    artist,
    album: '',
    durationMs: 0,
    coverUrl: sn.thumbnails?.high?.url ?? sn.thumbnails?.medium?.url ?? null,
    webUrl: `https://music.youtube.com/watch?v=${id}`,
    canStream: false,
    canDownload: false,
  };
}

const parseDur = (s?: string) => (s ? s.split(':').reduce((a, b) => a * 60 + (parseInt(b) || 0), 0) * 1000 : 0);
const parseViews = (s?: string) => {
  const n = parseInt((s ?? '').replace(/\D+/g, ''));
  return Number.isFinite(n) ? n : 0;
};

function collect(node: any, out: any[]) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const x of node) collect(x, out);
    return;
  }
  if (node.videoRenderer?.videoId) out.push(node.videoRenderer);
  for (const k of Object.keys(node)) {
    if (k !== 'videoRenderer') collect(node[k], out);
  }
}

async function searchWeb(query: string, limit: number): Promise<OnlineTrack[]> {
  const url = `https://www.youtube.com/results?search_query=${q(query + ' песня')}&sp=EgIQAQ%253D%253D&hl=ru`;
  const r = await api.httpGet(
    url,
    {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      'Accept-Language': 'ru,en;q=0.8',
      Cookie: 'CONSENT=YES+1; SOCS=CAI',
    },
    300,
  );
  const i = r.body.indexOf('ytInitialData');
  if (i < 0) throw new Error('no data');
  const start = r.body.indexOf('{', i);
  const end = r.body.indexOf(';</script>', start);
  if (start < 0 || end < 0) throw new Error('no data');
  const json = JSON.parse(r.body.slice(start, end));
  const vids: any[] = [];
  collect(json, vids);
  const seen = new Set<string>();
  const out: OnlineTrack[] = [];
  for (const v of vids) {
    if (seen.has(v.videoId)) continue;
    seen.add(v.videoId);
    const dur = parseDur(v.lengthText?.simpleText);
    if (dur && (dur < 45_000 || dur > 15 * 60_000)) continue; // не музыка: шорты и длинные подкасты/сборники
    const { artist, title } = splitTitle(v.title?.runs?.[0]?.text ?? '', v.ownerText?.runs?.[0]?.text ?? '');
    const thumbs = v.thumbnail?.thumbnails ?? [];
    out.push({
      source: 'youtube',
      id: String(v.videoId),
      title,
      artist,
      album: '',
      durationMs: dur,
      coverUrl: thumbs.length ? thumbs[thumbs.length - 1].url : null,
      webUrl: `https://www.youtube.com/watch?v=${v.videoId}`,
      popularity: Math.min(1, Math.log10(parseViews(v.viewCountText?.simpleText) + 1) / 9),
      canStream: false,
      canDownload: false,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export const youtube: Provider = {
  id: 'youtube',
  name: 'YouTube',
  requiresKey: false,
  keys: [{ field: 'youtube', label: 'YouTube Data API key (необязательно)' }],
  async search(query, limit) {
    const k = getKey('youtube');
    if (k) {
      const { data } = await getJson(
        `${BASE}/search?part=snippet&type=video&videoCategoryId=10&maxResults=${limit}&q=${q(query)}&key=${q(k)}`,
      );
      return (data.items ?? []).map(mapApi);
    }
    return searchWeb(query, limit);
  },
  async getTrack(id) {
    const k = getKey('youtube');
    if (!k) return null;
    const { data } = await getJson(`${BASE}/videos?part=snippet&id=${q(id)}&key=${q(k)}`, undefined, 3600);
    return data.items?.[0] ? mapApi(data.items[0]) : null;
  },
  async getStreamUrl() {
    return null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
