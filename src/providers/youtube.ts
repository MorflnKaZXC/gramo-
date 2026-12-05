import { getJson, getKey, q } from './http';
import { api } from '../lib/api';
import type { OnlineTrack, Provider } from './types';

// YouTube: без ключа — обычная поисковая выдача сайта (только метаданные и ссылки), с ключом — официальный Data API v3.
// Воспроизведение — только через официальный встроенный плеер YouTube (IFrame API): видео остаётся видимым, аудиопоток не извлекается.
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
    canStream: true,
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
  const url = `https://www.youtube.com/results?search_query=${q(query)}&sp=EgIQAQ%3D%3D&hl=ru`;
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
      canStream: true,
      canDownload: false,
    });
    if (out.length >= limit) break;
  }
  return out;
}

const PIPED = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://api.piped.private.coffee'];

/** Запасной путь: открытые зеркала Piped (только метаданные поиска «YouTube Music»). */
async function searchPiped(query: string, limit: number): Promise<OnlineTrack[]> {
  for (const base of PIPED) {
    try {
      const { data } = await getJson(`${base}/search?q=${q(query)}&filter=music_songs`, undefined, 300);
      const items: any[] = (data.items ?? []).filter((x: any) => x.url?.includes('watch?v='));
      if (!items.length) continue;
      return items.slice(0, limit).map((x) => {
        const id = String(x.url).split('v=')[1].split('&')[0];
        return {
          source: 'youtube',
          id,
          title: decode(x.title ?? ''),
          artist: decode(String(x.uploaderName ?? '').replace(/\s*-\s*Topic$/i, '')),
          album: '',
          durationMs: (x.duration ?? 0) * 1000,
          coverUrl: x.thumbnail ?? null,
          webUrl: `https://music.youtube.com/watch?v=${id}`,
          popularity: Math.min(1, Math.log10(Number(x.views || 0) + 1) / 9),
          canStream: true,
          canDownload: false,
        } as OnlineTrack;
      });
    } catch {
      /* пробуем следующее зеркало */
    }
  }
  return [];
}

async function searchKeyless(query: string, limit: number): Promise<OnlineTrack[]> {
  let main: OnlineTrack[] = [];
  let err: unknown = null;
  try {
    main = await searchWeb(query, limit);
  } catch (e) {
    err = e;
  }
  if (main.length >= 4) return main;
  const extra = await searchPiped(query, limit);
  const seen = new Set(main.map((x) => x.id));
  const merged = [...main, ...extra.filter((x) => !seen.has(x.id))];
  if (!merged.length && err) throw err;
  return merged;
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
    return searchKeyless(query, limit);
  },
  async getTrack(id) {
    const k = getKey('youtube');
    if (!k) return null;
    const { data } = await getJson(`${BASE}/videos?part=snippet&id=${q(id)}&key=${q(k)}`, undefined, 3600);
    return data.items?.[0] ? mapApi(data.items[0]) : null;
  },
  async getStreamUrl(id) {
    return `youtube:${id}`;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
