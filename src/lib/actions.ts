import { openUrl } from '@tauri-apps/plugin-opener';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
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

/** Добавляет временный онлайн-трек (id < 0) в библиотеку и возвращает постоянный Track. */
export async function addOnlineToLibrary(t: Track): Promise<Track> {
  const saved = await api.addRemoteTrack({
    source: t.source,
    remoteId: t.remoteId!,
    title: t.title,
    artist: t.artist,
    album: t.album,
    genre: t.genre || null,
    durationMs: t.durationMs,
    coverUrl: t.coverUrl,
    webUrl: t.webUrl,
  });
  await useApp.getState().reloadTracks();
  return saved;
}

export async function addTrackToPlaylist(playlistId: number, track: Track) {
  let id = track.id;
  if (id < 0 && track.remoteId) id = (await addOnlineToLibrary(track)).id;
  await api.addToPlaylist(playlistId, id);
  await useApp.getState().reloadPlaylists();
}

export function reportBulk(r: { added: number; skipped: number }) {
  useApp.getState().showToast(tr('toast_bulk', { added: r.added, skipped: r.skipped }));
}

/**
 * Меню «Добавить в плейлист» для нескольких треков (до 100 за раз).
 * getIds может сначала сохранить онлайн-треки в библиотеку.
 */
export function bulkPlaylistMenu(
  pos: { clientX: number; clientY: number },
  getIds: () => Promise<number[]>,
  onDone?: () => void,
) {
  const run = async (playlistId: number) => {
    try {
      const ids = (await getIds()).slice(0, 100);
      const r = await api.addTracksToPlaylist(playlistId, ids);
      await useApp.getState().reloadPlaylists();
      reportBulk(r);
      onDone?.();
    } catch (e) {
      useApp.getState().showToast(String(e instanceof Error ? e.message : e));
    }
  };
  const items: MenuItem[] = [
    {
      label: `♥ ${tr('liked')}`,
      onClick: async () => {
        try {
          const ids = (await getIds()).slice(0, 100);
          const app = useApp.getState();
          const fresh = ids.filter((id) => !app.favIds.has(id));
          for (const id of fresh) await api.setFavorite(id, true);
          await app.reloadTracks();
          app.showToast(tr('toast_bulk', { added: fresh.length, skipped: ids.length - fresh.length }));
          onDone?.();
        } catch (e) {
          useApp.getState().showToast(String(e instanceof Error ? e.message : e));
        }
      },
    },
    { separator: true, label: '' },
    ...useApp.getState().playlists.map((p) => ({
      label: p.name,
      onClick: () => run(p.id),
    })),
  ];
  items.push({ separator: true, label: '' }, {
    label: `${tr('new_playlist')}…`,
    onClick: async () => {
      const id = await createPlaylistInteractive();
      if (id) await run(id);
    },
  });
  useMenu.getState().show(pos.clientX, pos.clientY, items);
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

// ───────────── уведомление: тост, а если окно скрыто — системное ─────────────

export async function notifyUser(text: string) {
  const app = useApp.getState();
  if (app.visible && document.hasFocus()) {
    app.showToast(text);
    return;
  }
  try {
    let ok = await isPermissionGranted();
    if (!ok) ok = (await requestPermission()) === 'granted';
    if (ok) {
      sendNotification({ title: 'Gramo', body: text });
      return;
    }
  } catch {
    /* ignore */
  }
  app.showToast(text);
}

/** «Добавить текущий трек в любимые»: повторное нажатие убирает. Онлайн-трек сначала попадает в библиотеку. */
export async function toggleFavoriteCurrent() {
  const p = usePlayer.getState();
  const cur = p.current();
  if (!cur) return;
  try {
    let t = cur;
    if (t.id < 0) {
      if (!t.remoteId) return;
      t = await addOnlineToLibrary(t);
      p.replaceTrack(cur.path, t);
    }
    const app = useApp.getState();
    const was = app.favIds.has(t.id);
    app.toggleFav(t);
    await notifyUser(tr(was ? 'toast_fav_removed' : 'toast_fav_added', { name: t.title }));
  } catch (e) {
    useApp.getState().showToast(String(e instanceof Error ? e.message : e));
  }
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

export function openSource(o: { webUrl?: string | null }) {
  if (o.webUrl) openUrl(o.webUrl).catch(() => {});
}
