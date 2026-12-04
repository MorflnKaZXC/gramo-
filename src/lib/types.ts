export interface Track {
  id: number; // <0 для временных онлайн-треков, которых нет в библиотеке
  path: string;
  source: string; // 'local' | id провайдера
  remoteId: string | null;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverUrl: string | null;
  favorite: boolean;
  addedAt: number;
  streamUrl?: string; // только на клиенте
}

export interface Playlist {
  id: number;
  name: string;
  count: number;
}

export type Page = 'home' | 'search' | 'library' | 'playlists' | 'settings';
export type Repeat = 'off' | 'all' | 'one';

export interface Settings {
  theme: 'dark' | 'light';
  language: 'ru' | 'en';
  autostart: boolean;
  closeToTray: boolean;
  notifications: boolean;
  reduceMotion: boolean;
  musicFolders: string[];
  cacheDir: string;
  downloadsDir: string;
  cacheLimitMb: number;
  volume: number;
  shuffle: boolean;
  repeat: Repeat;
  providers: Record<string, boolean>;
  keys: Record<string, string>;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  language: typeof navigator !== 'undefined' && navigator.language.startsWith('ru') ? 'ru' : 'en',
  autostart: false,
  closeToTray: true,
  notifications: false,
  reduceMotion: false,
  musicFolders: [],
  cacheDir: '',
  downloadsDir: '',
  cacheLimitMb: 500,
  volume: 0.8,
  shuffle: false,
  repeat: 'off',
  providers: { jamendo: true, audius: true, archive: true, fma: false, soundcloud: false, youtube: false },
  keys: {},
};

export interface Paths {
  dataDir: string;
  cacheDir: string;
  downloadsDir: string;
  portable: boolean;
}
