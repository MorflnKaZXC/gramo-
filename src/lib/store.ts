import { create } from 'zustand';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { api } from './api';
import { debounce } from './format';
import { DEFAULT_SETTINGS, Page, Playlist, PlaylistGroup, Settings, Track } from './types';

interface AppState {
  ready: boolean;
  settings: Settings;
  tracks: Track[];
  favIds: Set<number>;
  playlists: Playlist[];
  groups: PlaylistGroup[];
  page: Page;
  nowOpen: boolean;
  settingsOpen: boolean;
  historyVersion: number;
  searchQuery: string;
  scanning: boolean;
  scan: { done: number; total: number };
  visible: boolean;
  toast: { id: number; text: string } | null;
  downloads: Record<string, number>;
  init: () => Promise<void>;
  setPage: (p: Page) => void;
  setNowOpen: (v: boolean) => void;
  setSettingsOpen: (v: boolean) => void;
  bumpHistory: () => void;
  setSearchQuery: (q: string) => void;
  patchSettings: (p: Partial<Settings>) => void;
  reloadTracks: () => Promise<void>;
  reloadPlaylists: () => Promise<void>;
  reloadGroups: () => Promise<void>;
  toggleFav: (t: Track) => void;
  showToast: (text: string) => void;
  setDownload: (key: string, v: number | null) => void;
}

const persist = debounce((s: Settings) => {
  api.saveSettings(s).catch(console.error);
}, 400);

function applySettings(s: Settings, prev?: Settings) {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.motion = s.reduceMotion ? 'reduced' : '';
  root.lang = s.language;
  if (!prev || prev.theme !== s.theme) {
    getCurrentWindow().setTheme(s.theme).catch(() => {});
  }
  if (!prev || prev.language !== s.language) {
    api.setTrayLanguage(s.language).catch(() => {});
  }
}

let toastId = 0;
let toastTimer: number | undefined;

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  tracks: [],
  favIds: new Set(),
  playlists: [],
  groups: [],
  page: 'home',
  nowOpen: false,
  settingsOpen: false,
  historyVersion: 0,
  searchQuery: '',
  scanning: false,
  scan: { done: 0, total: 0 },
  visible: true,
  toast: null,
  downloads: {},

  async init() {
    const saved: Partial<Settings> = await api.getSettings().catch((): Partial<Settings> => ({}));
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      providers: { ...DEFAULT_SETTINGS.providers, ...(saved.providers ?? {}) },
      keys: { ...(saved.keys ?? {}) },
      hotkeys: { ...(saved.hotkeys ?? {}) },
    };
    // апдейт: новые открытые источники (iTunes, Deezer, YouTube без ключа) включаем один раз
    if (!saved.providers || saved.providers.itunes === undefined) {
      settings.providers = { ...settings.providers, itunes: true, deezer: true, youtube: true };
    }
    set({ settings });
    applySettings(settings);
    await Promise.all([get().reloadTracks(), get().reloadPlaylists(), get().reloadGroups()]);
    set({ ready: true, scanning: await api.isScanning().catch(() => false) });

    let lastReload = 0;
    await listen('scan-started', () => set({ scanning: true }));
    await listen<{ done: number; total: number }>('scan-progress', (e) => {
      set({ scan: e.payload });
      if (Date.now() - lastReload > 3000) {
        lastReload = Date.now();
        get().reloadTracks();
      }
    });
    await listen('scan-done', () => {
      set({ scanning: false });
      get().reloadTracks();
    });
    await listen<boolean>('window-visible', (e) => {
      if (get().visible === e.payload) return;
      set({ visible: e.payload });
      if (e.payload) delete document.documentElement.dataset.paused;
      else document.documentElement.dataset.paused = '1';
    });
    await listen<{ key: string; received: number; total: number }>('download-progress', (e) => {
      const { key, received, total } = e.payload;
      get().setDownload(key, total > 0 ? received / total : 0.01);
    });
  },

  setPage: (page) => set({ page, nowOpen: false }),
  setNowOpen: (nowOpen) => set({ nowOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  bumpHistory: () => set((s) => ({ historyVersion: s.historyVersion + 1 })),
  setSearchQuery: (searchQuery) => set({ searchQuery }),

  patchSettings(p) {
    const prev = get().settings;
    const next = { ...prev, ...p };
    set({ settings: next });
    applySettings(next, prev);
    persist(next);
  },

  async reloadTracks() {
    const tracks = await api.listTracks().catch(() => [] as Track[]);
    set({ tracks, favIds: new Set(tracks.filter((t) => t.favorite).map((t) => t.id)) });
  },

  async reloadPlaylists() {
    set({ playlists: await api.listPlaylists().catch(() => [] as Playlist[]) });
  },

  async reloadGroups() {
    set({ groups: await api.listGroups().catch(() => [] as PlaylistGroup[]) });
  },

  toggleFav(t) {
    if (t.id < 0) return;
    const fav = new Set(get().favIds);
    const on = !fav.has(t.id);
    if (on) fav.add(t.id);
    else fav.delete(t.id);
    set({ favIds: fav });
    api.setFavorite(t.id, on).catch(console.error);
  },

  showToast(text) {
    const id = ++toastId;
    set({ toast: { id, text } });
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 3500);
  },

  setDownload(key, v) {
    const d = { ...get().downloads };
    if (v === null) delete d[key];
    else d[key] = v;
    set({ downloads: d });
  },
}));
