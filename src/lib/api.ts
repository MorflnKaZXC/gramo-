import { invoke } from '@tauri-apps/api/core';
import type { HistEntry, Paths, Playlist, PlaylistGroup, RecoBlock, Settings, Track } from './types';

export interface RemoteMeta {
  source: string;
  remoteId: string;
  title: string;
  artist: string;
  album: string;
  genre?: string | null;
  durationMs: number;
  coverUrl: string | null;
  webUrl?: string | null;
}

export interface PlayRec {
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
  listenedMs: number;
  counted: boolean;
  skipped: boolean;
  day: string;
}

export interface Seed {
  artist: string;
  genre: string;
  album: string;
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
  searchLibrary: (query: string, limit = 300) => invoke<Track[]>('search_library', { query, limit }),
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
  addTracksToPlaylist: (playlistId: number, trackIds: number[]) =>
    invoke<{ added: number; skipped: number }>('add_tracks_to_playlist', { playlistId, trackIds }),
  removeFromPlaylist: (playlistId: number, trackId: number) =>
    invoke<void>('remove_from_playlist', { playlistId, trackId }),
  playlistCoverPreview: (src: string) => invoke<string>('playlist_cover_preview', { src }),
  playlistCoverSave: (id: number, tmp: string) => invoke<void>('playlist_cover_save', { id, tmp }),
  playlistCoverDelete: (id: number) => invoke<void>('playlist_cover_delete', { id }),

  listGroups: () => invoke<PlaylistGroup[]>('list_groups'),
  createGroup: (name: string) => invoke<number>('create_group', { name }),
  renameGroup: (id: number, name: string) => invoke<void>('rename_group', { id, name }),
  deleteGroup: (id: number) => invoke<void>('delete_group', { id }),
  setPlaylistGroup: (playlistId: number, groupId: number | null) =>
    invoke<void>('set_playlist_group', { playlistId, groupId }),
  groupCoverSave: (id: number, tmp: string) => invoke<void>('group_cover_save', { id, tmp }),
  groupCoverDelete: (id: number) => invoke<void>('group_cover_delete', { id }),

  getCover: (id: number) => invoke<string | null>('get_cover', { id }),
  lookupCover: (artist: string, title: string, album: string) =>
    invoke<string | null>('lookup_cover', { artist, title, album }),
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

  recordPlay: (p: PlayRec) => invoke<void>('record_play', { p }),
  historyAll: (limit = 30000) => invoke<HistEntry[]>('history_all', { limit }),
  historyClearDay: (day: string) => invoke<void>('history_clear_day', { day }),
  historyClearAll: () => invoke<void>('history_clear_all'),
  similarTracks: (seeds: Seed[], exclude: number[], limit: number) =>
    invoke<Track[]>('similar_tracks', { seeds, exclude, limit }),
  recommendations: (day: string, force = false) =>
    invoke<{ blocks: RecoBlock[]; updatedAt: number }>('recommendations', { day, force }),
};
