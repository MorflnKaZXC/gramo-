import { useCallback, useEffect, useState } from 'react';
import { Cover } from '../components/Cover';
import { bumpPlaylistCover, CoverEditor, PlaylistAvatar, pickCoverFile } from '../components/CoverEditor';
import { useConfirm, usePrompt } from '../components/overlays';
import { ImageIcon, List, Play, Plus, Shuffle, Trash, Back } from '../components/icons';
import { TrackList } from '../components/TrackList';
import { createPlaylistInteractive } from '../lib/actions';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { Playlist, Track } from '../lib/types';

function Detail({ pl, onBack }: { pl: Playlist; onBack: () => void }) {
  const t = useT();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [name, setName] = useState(pl.name);
  const reloadPlaylists = useApp((s) => s.reloadPlaylists);
  const libTracks = useApp((s) => s.tracks);
  const [editSrc, setEditSrc] = useState<string | null>(null);
  const cur = useApp((s) => s.playlists.find((p) => p.id === pl.id)) ?? pl;

  const load = useCallback(() => {
    api.playlistTracks(pl.id).then(setTracks).catch(() => setTracks([]));
  }, [pl.id]);
  useEffect(load, [load, libTracks]);

  const play = (shuffle: boolean) => {
    const p = usePlayer.getState();
    if (shuffle !== p.shuffle) p.toggleShuffle();
    p.playQueue(tracks, 0);
  };

  return (
    <div className="page">
      <div className="detail-head">
        <button className="icon-btn" onClick={onBack} title={t('back')}>
          <Back />
        </button>
        {cur.cover ? (
          <PlaylistAvatar p={cur} className="detail-cover" full />
        ) : (
          <div className="detail-cover mosaic">
            {tracks.slice(0, 4).map((x) => (
              <Cover key={x.id} track={x} className="mosaic-cell" />
            ))}
            {tracks.length === 0 && <List />}
          </div>
        )}
        <div>
          <h1 className="page-title">{name}</h1>
          <div className="muted">{t('songs_count', { n: tracks.length })}</div>
        </div>
        <div className="spacer" />
        <button className="btn" disabled={!tracks.length} onClick={() => play(false)}>
          <Play /> {t('play_all')}
        </button>
        <button className="btn ghost" disabled={!tracks.length} onClick={() => play(true)}>
          <Shuffle /> {t('shuffle_play')}
        </button>
        <button
          className="btn ghost"
          onClick={async () => {
            const n = await usePrompt.getState().ask(t('rename'), name);
            if (n) {
              await api.renamePlaylist(pl.id, n);
              setName(n);
              reloadPlaylists();
            }
          }}
        >
          {t('rename')}
        </button>
        <button
          className="btn ghost"
          onClick={async () => {
            const f = await pickCoverFile();
            if (f) setEditSrc(f);
          }}
        >
          <ImageIcon /> {cur.cover ? t('pl_cover_replace') : t('pl_cover_set')}
        </button>
        {cur.cover && (
          <button
            className="btn ghost"
            onClick={async () => {
              if (!(await useConfirm.getState().ask(t('pl_cover_delete_q')))) return;
              await api.playlistCoverDelete(pl.id);
              bumpPlaylistCover(pl.id);
              await reloadPlaylists();
            }}
          >
            {t('pl_cover_delete')}
          </button>
        )}
        <button
          className="icon-btn"
          title={t('delete')}
          onClick={async () => {
            await api.deletePlaylist(pl.id);
            await reloadPlaylists();
            onBack();
          }}
        >
          <Trash />
        </button>
      </div>
      <TrackList tracks={tracks} playlistId={pl.id} onChanged={load} />
      {editSrc && <CoverEditor playlist={cur} src={editSrc} onClose={() => setEditSrc(null)} />}
    </div>
  );
}

export function PlaylistsPage() {
  const t = useT();
  const playlists = useApp((s) => s.playlists);
  const [openId, setOpenId] = useState<number | null>(null);
  const pl = playlists.find((p) => p.id === openId);

  if (pl) return <Detail pl={pl} onBack={() => setOpenId(null)} />;
  return (
    <div className="page scroll">
      <div className="page-head">
        <h1 className="page-title">{t('nav_playlists')}</h1>
        <button
          className="btn"
          onClick={async () => {
            const id = await createPlaylistInteractive();
            if (id) setOpenId(id);
          }}
        >
          <Plus /> {t('new_playlist')}
        </button>
      </div>
      {playlists.length === 0 ? (
        <div className="empty">{t('no_playlists')}</div>
      ) : (
        <div className="grid">
          {playlists.map((p) => (
            <button key={p.id} className="card-item" onClick={() => setOpenId(p.id)}>
              <div className="card-cover-wrap pl-cover">
                <PlaylistAvatar p={p} className="fill" />
              </div>
              <div className="card-title">{p.name}</div>
              <div className="card-sub">{t('songs_count', { n: p.count })}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
