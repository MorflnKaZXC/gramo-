import { invoke } from '@tauri-apps/api/core';
import type { Paths, Playlist, Settings, Track } from './types';

export interface RemoteMeta {
  source: string;
  remoteId: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverUrl: string | null;
}

export const api = {
  getSettings: () => invoke<Partial<Settings>>('get_settings'),
  saveSettings: (settings: Settings) => invoke<void>('save_settings', { settings }),
  getPaths: () => invoke<Paths>('get_paths'),
  setDataDir: (path: string) => invoke<void>('set_data_dir', { path }),
  restartApp: () => invoke<void>('restart_app'),
  setTrayLanguage: (lang: string) => invoke<void>('set_tray_language', { lang }),
  setTrayTooltip: (text: string) => invoke<void>('set_tray_tooltip', { text }),

  scanLibrary: () => invoke<void>('scan_library'),
  isScanning: () => invoke<boolean>('is_scanning'),
  listTracks: () => invoke<Track[]>('list_tracks'),
  setFavorite: (id: number, favorite: boolean) => invoke<void>('set_favorite', { id, favorite }),
  addRemoteTrack: (meta: RemoteMeta) => invoke<Track>('add_remote_track', { meta }),
  removeTrack: (id: number) => invoke<void>('remove_track', { id }),

  listPlaylists: () => invoke<Playlist[]>('list_playlists'),
  createPlaylist: (name: string) => invoke<number>('create_playlist', { name }),
  renamePlaylist: (id: number, name: string) => invoke<void>('rename_playlist', { id, name }),
  deletePlaylist: (id: number) => invoke<void>('delete_playlist', { id }),
  playlistTracks: (id: number) => invoke<Track[]>('playlist_tracks', { id }),
  addToPlaylist: (playlistId: number, trackId: number) =>
    invoke<void>('add_to_playlist', { playlistId, trackId }),
  removeFromPlaylist: (playlistId: number, trackId: number) =>
    invoke<void>('remove_from_playlist', { playlistId, trackId }),

  getCover: (id: number) => invoke<string | null>('get_cover', { id }),
  getLyrics: (id: number) => invoke<string | null>('get_lyrics', { id }),

  httpGet: (url: string, headers?: Record<string, string>, ttlSecs?: number) =>
    invoke<{ body: string; stale: boolean }>('http_get_cached', { url, headers, ttlSecs }),
  cacheSize: () => invoke<number>('cache_size'),
  clearCache: () => invoke<void>('clear_cache'),
  pruneCache: (limitMb: number) => invoke<void>('prune_cache_cmd', { limitMb }),
  downloadTrack: (
    key: string,
    url: string,
    filename: string,
    meta: RemoteMeta,
    headers?: Record<string, string>,
  ) => invoke<Track>('download_track', { key, url, filename, headers, meta }),
};
