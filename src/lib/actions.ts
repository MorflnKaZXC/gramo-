import { openUrl } from '@tauri-apps/plugin-opener';
import type { MenuItem } from '../components/overlays';
import { useMenu, usePrompt } from '../components/overlays';
import { getProvider, OnlineTrack, trackMeta } from '../providers';
import { api } from './api';
import { tr } from './i18n';
import { usePlayer } from './player';
import { useApp } from './store';
import type { Track } from './types';

export async function createPlaylistInteractive(): Promise<number | null> {
  const name = await usePrompt.getState().ask(tr('playlist_name'), '');
  if (!name) return null;
  const id = await api.createPlaylist(name);
  await useApp.getState().reloadPlaylists();
  return id;
}

export async function addTrackToPlaylist(playlistId: number, track: Track) {
  let id = track.id;
  if (id < 0 && track.remoteId) id = (await addOnlineToLibrary(track)).id;
  await api.addToPlaylist(playlistId, id);
  await useApp.getState().reloadPlaylists();
}

/** Добавляет временный онлайн-трек (id < 0) в библиотеку и возвращает постоянный Track. */
export async function addOnlineToLibrary(t: Track): Promise<Track> {
  const saved = await api.addRemoteTrack({
    source: t.source,
    remoteId: t.remoteId!,
    title: t.title,
    artist: t.artist,
    album: t.album,
    durationMs: t.durationMs,
    coverUrl: t.coverUrl,
  });
  await useApp.getState().reloadTracks();
  return saved;
}

export function trackMenu(
  e: { clientX: number; clientY: number },
  track: Track,
  opts: { playlistId?: number; onChanged?: () => void } = {},
) {
  const { playlists } = useApp.getState();
  const items: MenuItem[] = [
    { label: tr('play_next'), onClick: () => usePlayer.getState().playNext(track) },
    {
      label: tr('add_to_queue'),
      onClick: () => {
        usePlayer.getState().enqueue(track);
        useApp.getState().showToast(tr('toast_added_queue'));
      },
    },
    { separator: true, label: '' },
    ...playlists.map((p) => ({
      label: `${tr('add_to_playlist')}: ${p.name}`,
      onClick: async () => {
        await addTrackToPlaylist(p.id, track);
        opts.onChanged?.();
      },
    })),
    {
      label: `${tr('add_to_playlist')}: ${tr('new_playlist')}…`,
      onClick: async () => {
        const id = await createPlaylistInteractive();
        if (id) {
          await addTrackToPlaylist(id, track);
          opts.onChanged?.();
        }
      },
    },
  ];
  if (opts.playlistId) {
    items.push({ separator: true, label: '' }, {
      label: tr('remove_from_playlist'),
      onClick: async () => {
        await api.removeFromPlaylist(opts.playlistId!, track.id);
        await useApp.getState().reloadPlaylists();
        opts.onChanged?.();
      },
    });
  }
  if (track.source !== 'local' && track.id > 0) {
    items.push({ separator: true, label: '' }, {
      label: tr('remove_from_library'),
      onClick: async () => {
        await api.removeTrack(track.id);
        await useApp.getState().reloadTracks();
        opts.onChanged?.();
      },
    });
  }
  useMenu.getState().show(e.clientX, e.clientY, items);
}

// ───────────── онлайн-каталог ─────────────

export async function addOnlineTrack(o: OnlineTrack) {
  const saved = await api.addRemoteTrack(trackMeta(o));
  await useApp.getState().reloadTracks();
  useApp.getState().showToast(tr('toast_added'));
  return saved;
}

const extOf = (url: string) => {
  const m = /\.(mp3|flac|ogg|opus|m4a|aac|wav)(?:[?#]|$)/i.exec(url);
  return m ? m[1].toLowerCase() : 'mp3';
};

/** Скачивание офлайн — только если источник пометил трек как разрешённый (лицензия). */
export async function downloadOnlineTrack(o: OnlineTrack) {
  if (!o.canDownload) return;
  const app = useApp.getState();
  const key = `${o.source}:${o.id}`;
  app.setDownload(key, 0.01);
  try {
    const url = o.downloadUrl ?? (await getProvider(o.source)?.getStreamUrl(o.id));
    if (!url) throw new Error('no url');
    const fname = `${o.artist ? o.artist + ' - ' : ''}${o.title}.${extOf(url)}`;
    await api.downloadTrack(key, url, fname, trackMeta(o), o.downloadHeaders);
    await app.reloadTracks();
    app.showToast(tr('toast_downloaded', { name: o.title }));
  } catch (e) {
    app.showToast(tr('toast_download_fail', { msg: String(e instanceof Error ? e.message : e) }));
  } finally {
    useApp.getState().setDownload(key, null);
  }
}

export function openSource(o: OnlineTrack) {
  if (o.webUrl) openUrl(o.webUrl).catch(() => {});
}
