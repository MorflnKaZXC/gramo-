import { getJson, q } from './http';
import type { OnlineTrack, Provider } from './types';

const FORMATS = ['VBR MP3', '128Kbps MP3', '64Kbps MP3', 'MP3', 'Ogg Vorbis', 'Flac'];

const free = (lic?: string) => !!lic && /creativecommons\.org|publicdomain/i.test(lic);
const first = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''));

function parseLen(v: unknown): number {
  const s = String(v ?? '');
  if (s.includes(':')) return s.split(':').reduce((a, b) => a * 60 + parseFloat(b), 0) * 1000;
  return (parseFloat(s) || 0) * 1000;
}

function map(d: any): OnlineTrack {
  const lic = first(d.licenseurl) || undefined;
  return {
    source: 'archive',
    id: String(d.identifier),
    title: first(d.title),
    artist: first(d.creator),
    album: '',
    durationMs: 0,
    coverUrl: `https://archive.org/services/img/${q(String(d.identifier))}`,
    webUrl: `https://archive.org/details/${q(String(d.identifier))}`,
    license: lic,
    popularity: Math.min(1, Math.log10(Number(first(d.downloads) || 0) + 1) / 7),
    canStream: true,
    canDownload: free(lic), // только CC / public domain
  };
}

async function pickFile(id: string): Promise<{ url: string; durationMs: number } | null> {
  const { data } = await getJson(`https://archive.org/metadata/${q(id)}`, undefined, 3600);
  const files: any[] = data.files ?? [];
  for (const fmt of FORMATS) {
    const f = files.find((x) => x.format === fmt);
    if (f) {
      const path = String(f.name).split('/').map(encodeURIComponent).join('/');
      return { url: `https://archive.org/download/${q(id)}/${path}`, durationMs: parseLen(f.length) };
    }
  }
  return null;
}

export const archive: Provider = {
  id: 'archive',
  name: 'Internet Archive',
  requiresKey: false,
  keys: [],
  async search(query, limit) {
    const qs =
      `q=${q(`(${query}) AND mediatype:audio`)}` +
      `&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=licenseurl&fl%5B%5D=downloads` +
      `&sort%5B%5D=${q('downloads desc')}&rows=${limit}&page=1&output=json`;
    const { data } = await getJson(`https://archive.org/advancedsearch.php?${qs}`);
    return (data.response?.docs ?? []).map(map);
  },
  async getTrack(id) {
    const { data } = await getJson(`https://archive.org/metadata/${q(id)}`, undefined, 3600);
    if (!data.metadata) return null;
    const t = map({ ...data.metadata, identifier: id });
    const f = await pickFile(id);
    t.durationMs = f?.durationMs ?? 0;
    t.streamUrl = f?.url;
    t.canStream = !!f;
    return t;
  },
  async getStreamUrl(id) {
    return (await pickFile(id))?.url ?? null;
  },
  async getCover(t) {
    return t.coverUrl ?? null;
  },
};
