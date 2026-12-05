import type { Track } from '../lib/types';

export interface OnlineTrack {
  source: string;
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverUrl: string | null;
  streamUrl?: string;
  downloadUrl?: string;
  downloadHeaders?: Record<string, string>;
  webUrl?: string;
  license?: string;
  genre?: string;
  popularity?: number; // 0..1, для ранжирования
  score?: number;
  alsoFrom?: OnlineTrack[]; // тот же трек из других источников (дубликаты объединены)
  previewOnly?: boolean; // воспроизводится только короткий фрагмент (30 с)
  canStream: boolean;
  canDownload: boolean; // true только если лицензия/настройки источника разрешают
}

export interface KeyField {
  field: string;
  label: string;
}

/** Единый интерфейс источника. Чтобы добавить новый — реализуйте его и зарегистрируйте в providers/index.ts */
export interface Provider {
  id: string;
  name: string;
  keys: KeyField[];
  /** Режим работы: ключи обязательны? Если да — без них search бросает Error('need_key') */
  requiresKey: boolean;
  search(query: string, limit: number): Promise<OnlineTrack[]>;
  getTrack(id: string): Promise<OnlineTrack | null>;
  getStreamUrl(id: string): Promise<string | null>;
  getCover(track: OnlineTrack | Track): Promise<string | null>;
}
