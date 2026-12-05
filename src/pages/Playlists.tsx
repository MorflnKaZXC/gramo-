import { useCallback, useEffect, useMemo, useState } from 'react';
import { Cover } from '../components/Cover';
import { bumpPlaylistCover, CoverEditor, PlaylistAvatar, pickCoverFile } from '../components/CoverEditor';
import { useConfirm, useMenu, usePrompt } from '../components/overlays';
import { Back, Folder, HeartFill, ImageIcon, List, Play, Plus, Shuffle, Trash } from '../components/icons';
import { TrackList } from '../components/TrackList';
import type { MenuItem } from '../components/overlays';
import { createPlaylistInteractive } from '../lib/actions';
import { api } from '../lib/api';
import { tr, useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { Playlist, PlaylistGroup, Track } from '../lib/types';

/** Меню «Переместить в группу» для плейлиста. */
async function newGroupInteractive(): Promise<number | null> {
  const name = await usePrompt.getState().ask(tr('group_name'), '');
  if (!name) return null;
  const id = await api.createGroup(name);
  await useApp.getState().reloadGroups();
  return id;
}

function moveToGroupMenu(pos: { clientX: number; clientY: number }, pl: Playlist) {
  const move = async (gid: number | null) => {
    await api.setPlaylistGroup(pl.id, gid);
    await Promise.all([useApp.getState().reloadPlaylists(), useApp.getState().reloadGroups()]);
  };
  const items: MenuItem[] = useApp.getState().groups.map((g) => ({
    label: `${g.id === pl.groupId ? '✓ ' : ''}${g.name}`,
    onClick: () => move(g.id),
  }));
  items.push({ separator: true, label: '' });
  if (pl.groupId !== null) items.push({ label: tr('group_none'), onClick: () => move(null) });
  items.push({
    label: `${tr('group_new')}…`,
    onClick: async () => {
      const id = await newGroupInteractive();
      if (id) await move(id);
    },
  });
  useMenu.getState().show(pos.clientX, pos.clientY, items);
}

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
        <button className="btn ghost" onClick={(e) => moveToGroupMenu(e, cur)}>
          <Folder /> {t('group_move')}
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

function LikedDetail({ onBack }: { onBack: () => void }) {
  const t = useT();
  const tracks = useApp((s) => s.tracks);
  const favIds = useApp((s) => s.favIds);
  const liked = useMemo(() => tracks.filter((x) => favIds.has(x.id)).sort((a, b) => b.addedAt - a.addedAt || b.id - a.id), [tracks, favIds]);
  const play = (shuffle: boolean) => {
    const p = usePlayer.getState();
    if (shuffle !== p.shuffle) p.toggleShuffle();
    p.playQueue(liked, 0);
  };
  return (
    <div className="page">
      <div className="detail-head">
        <button className="icon-btn" onClick={onBack} title={t('back')}>
          <Back />
        </button>
        <div className="pl-avatar detail-cover liked">
          <HeartFill />
        </div>
        <div>
          <h1 className="page-title">{t('liked')}</h1>
          <div className="muted">{t('songs_count', { n: liked.length })}</div>
        </div>
        <div className="spacer" />
        <button className="btn" disabled={!liked.length} onClick={() => play(false)}>
          <Play /> {t('play_all')}
        </button>
        <button className="btn ghost" disabled={!liked.length} onClick={() => play(true)}>
          <Shuffle /> {t('shuffle_play')}
        </button>
      </div>
      <TrackList tracks={liked} empty={t('liked_empty')} />
    </div>
  );
}

function PlaylistGrid({ list, onOpen }: { list: Playlist[]; onOpen: (id: number) => void }) {
  const t = useT();
  return (
    <>
      {list.map((p) => (
        <button
          key={p.id}
          className="card-item"
          onClick={() => onOpen(p.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            moveToGroupMenu(e, p);
          }}
        >
          <div className="card-cover-wrap pl-cover">
            <PlaylistAvatar p={p} className="fill" />
          </div>
          <div className="card-title">{p.name}</div>
          <div className="card-sub">{t('songs_count', { n: p.count })}</div>
        </button>
      ))}
    </>
  );
}

function GroupDetail({ group, onBack, onOpen }: { group: PlaylistGroup; onBack: () => void; onOpen: (id: number) => void }) {
  const t = useT();
  const playlists = useApp((s) => s.playlists);
  const reloadGroups = useApp((s) => s.reloadGroups);
  const [editSrc, setEditSrc] = useState<string | null>(null);
  const list = playlists.filter((p) => p.groupId === group.id);
  return (
    <div className="page scroll">
      <div className="detail-head">
        <button className="icon-btn" onClick={onBack} title={t('back')}>
          <Back />
        </button>
        <PlaylistAvatar p={group} kind="group" full className="detail-cover" />
        <div>
          <h1 className="page-title">{group.name}</h1>
          <div className="muted">{t('playlists_count', { n: list.length })}</div>
        </div>
        <div className="spacer" />
        <button
          className="btn ghost"
          onClick={async () => {
            const n = await usePrompt.getState().ask(t('rename'), group.name);
            if (n) {
              await api.renameGroup(group.id, n);
              reloadGroups();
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
          <ImageIcon /> {group.cover ? t('pl_cover_replace') : t('pl_cover_set')}
        </button>
        {group.cover && (
          <button
            className="btn ghost"
            onClick={async () => {
              if (!(await useConfirm.getState().ask(t('pl_cover_delete_q')))) return;
              await api.groupCoverDelete(group.id);
              bumpPlaylistCover(group.id, 'group');
              await reloadGroups();
            }}
          >
            {t('pl_cover_delete')}
          </button>
        )}
        <button
          className="icon-btn"
          title={t('group_delete')}
          onClick={async () => {
            if (!(await useConfirm.getState().ask(t('group_delete_q'), t('group_delete_note')))) return;
            await api.deleteGroup(group.id);
            await Promise.all([useApp.getState().reloadPlaylists(), reloadGroups()]);
            onBack();
          }}
        >
          <Trash />
        </button>
      </div>
      {list.length === 0 ? (
        <div className="empty">{t('group_empty')}</div>
      ) : (
        <div className="grid">
          <PlaylistGrid list={list} onOpen={onOpen} />
        </div>
      )}
      {editSrc && <CoverEditor playlist={group} kind="group" src={editSrc} onClose={() => setEditSrc(null)} />}
    </div>
  );
}

type View = { k: 'list' } | { k: 'liked' } | { k: 'playlist'; id: number } | { k: 'group'; id: number };

export function PlaylistsPage() {
  const t = useT();
  const playlists = useApp((s) => s.playlists);
  const groups = useApp((s) => s.groups);
  const likedCount = useApp((s) => s.favIds.size);
  const [view, setView] = useState<View>({ k: 'list' });
  const [from, setFrom] = useState<View>({ k: 'list' }); // откуда открыт плейлист (чтобы «Назад» вёл в группу)

  const home = () => setView({ k: 'list' });
  const openPlaylist = (id: number) => {
    setFrom(view);
    setView({ k: 'playlist', id });
  };

  if (view.k === 'liked') return <LikedDetail onBack={home} />;
  if (view.k === 'playlist') {
    const pl = playlists.find((p) => p.id === view.id);
    if (pl) return <Detail pl={pl} onBack={() => setView(from)} />;
  }
  if (view.k === 'group') {
    const g = groups.find((x) => x.id === view.id);
    if (g) return <GroupDetail group={g} onBack={home} onOpen={openPlaylist} />;
  }

  const loose = playlists.filter((p) => p.groupId === null || !groups.some((g) => g.id === p.groupId));
  return (
    <div className="page scroll">
      <div className="page-head">
        <h1 className="page-title">{t('nav_playlists')}</h1>
        <div className="btn-group">
          <button
            className="btn ghost"
            onClick={async () => {
              const id = await newGroupInteractive();
              if (id) setView({ k: 'group', id });
            }}
          >
            <Folder /> {t('group_new')}
          </button>
          <button
            className="btn"
            onClick={async () => {
              const id = await createPlaylistInteractive();
              if (id) {
                setFrom({ k: 'list' });
                setView({ k: 'playlist', id });
              }
            }}
          >
            <Plus /> {t('new_playlist')}
          </button>
        </div>
      </div>
      <div className="grid">
        <button className="card-item" onClick={() => setView({ k: 'liked' })}>
          <div className="card-cover-wrap pl-cover">
            <div className="pl-avatar fill liked">
              <HeartFill />
            </div>
          </div>
          <div className="card-title">{t('liked')}</div>
          <div className="card-sub">{t('songs_count', { n: likedCount })}</div>
        </button>
        {groups.map((g) => (
          <button key={`g${g.id}`} className="card-item" onClick={() => setView({ k: 'group', id: g.id })}>
            <div className="card-cover-wrap pl-cover group">
              <PlaylistAvatar p={g} kind="group" className="fill" />
            </div>
            <div className="card-title">{g.name}</div>
            <div className="card-sub">{t('playlists_count', { n: g.count })}</div>
          </button>
        ))}
        <PlaylistGrid list={loose} onOpen={openPlaylist} />
      </div>
      {playlists.length === 0 && groups.length === 0 && <div className="empty">{t('no_playlists')}</div>}
    </div>
  );
}
