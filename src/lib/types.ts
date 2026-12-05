export interface Track {
  id: number; // <0 для временных онлайн-треков, которых нет в библиотеке
  path: string;
  source: string; // 'local' | id провайдера
  remoteId: string | null;
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationMs: number;
  coverUrl: string | null;
  webUrl: string | null;
  favorite: boolean;
  addedAt: number;
  streamUrl?: string; // только на клиенте
}

export interface Playlist {
  id: number;
  name: string;
  count: number;
  cover: string | null; // миниатюра 256 px (путь к файлу)
  coverFull: string | null; // оптимизированная копия (путь к файлу)
  groupId: number | null;
}

export interface PlaylistGroup {
  id: number;
  name: string;
  count: number;
  cover: string | null;
  coverFull: string | null;
}

export type Page = 'home' | 'search' | 'library' | 'playlists' | 'history';
export type Repeat = 'off' | 'all' | 'one';

export interface HotkeyBind {
  combo: string; // например "Ctrl+Alt+KeyK", "Alt+CapsLock", "Space"; пусто = не назначено
  global: boolean; // работает из трея (глобальный хоткей ОС)
  enabled: boolean;
}

export interface Settings {
  theme: 'dark' | 'light';
  language: 'ru' | 'en';
  autostart: boolean;
  closeToTray: boolean;
  notifications: boolean;
  reduceMotion: boolean;
  autoplay: boolean;
  musicFolders: string[];
  cacheDir: string;
  downloadsDir: string;
  cacheLimitMb: number;
  volume: number;
  shuffle: boolean;
  repeat: Repeat;
  providers: Record<string, boolean>;
  keys: Record<string, string>;
  /** Переопределения хоткеев; недостающие поля берутся из значений по умолчанию */
  hotkeys: Record<string, Partial<HotkeyBind>>;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  language: typeof navigator !== 'undefined' && navigator.language.startsWith('ru') ? 'ru' : 'en',
  autostart: false,
  closeToTray: true,
  notifications: false,
  reduceMotion: false,
  autoplay: true,
  musicFolders: [],
  cacheDir: '',
  downloadsDir: '',
  cacheLimitMb: 500,
  volume: 0.8,
  shuffle: false,
  repeat: 'off',
  providers: { itunes: true, deezer: true, audius: true, archive: true, youtube: true, jamendo: true, fma: false, soundcloud: false },
  keys: {},
  hotkeys: {},
};

export interface Paths {
  dataDir: string;
  cacheDir: string;
  downloadsDir: string;
  portable: boolean;
}

export interface HistEntry {
  id: number;
  trackId: number | null;
  path: string;
  source: string;
  remoteId: string | null;
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationMs: number;
  coverUrl: string | null;
  webUrl: string | null;
  ts: number;
  day: string;
}

export interface RecoBlock {
  id: string;
  kind: 'daily' | 'artist' | 'genre' | 'forgotten' | 'new';
  param: string | null;
  tracks: Track[];
}
