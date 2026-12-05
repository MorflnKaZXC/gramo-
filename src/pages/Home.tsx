import { useEffect, useMemo, useState } from 'react';
import { Cover } from '../components/Cover';
import { Folder, Play, Plus, Sparkle } from '../components/icons';
import { api } from '../lib/api';
import { localDay } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { RecoBlock, Track } from '../lib/types';

function Card({ track, onPlay }: { track: Track; onPlay: () => void }) {
  const t = useT();
  return (
    <button className="card-item" onClick={onPlay}>
      <div className="card-cover-wrap">
        <Cover track={track} className="card-cover" />
        <span className="card-play">
          <Play />
        </span>
      </div>
      <div className="card-title">{track.title}</div>
      <div className="card-sub">{track.artist || t('unknown_artist')}</div>
    </button>
  );
}

export function HomePage() {
  const t = useT();
  const tracks = useApp((s) => s.tracks);
  const favIds = useApp((s) => s.favIds);
  const playlists = useApp((s) => s.playlists);
  const setPage = useApp((s) => s.setPage);
  const setSettingsOpen = useApp((s) => s.setSettingsOpen);
  const historyVersion = useApp((s) => s.historyVersion);
  const showToast = useApp((s) => s.showToast);
  const [reco, setReco] = useState<RecoBlock[]>([]);
  const [busy, setBusy] = useState(false);
  const playQueue = usePlayer((s) => s.playQueue);

  const recent = useMemo(() => [...tracks].sort((a, b) => b.addedAt - a.addedAt || b.id - a.id).slice(0, 18), [tracks]);
  const favs = useMemo(() => tracks.filter((x) => favIds.has(x.id)).slice(0, 18), [tracks, favIds]);

  const loadReco = (force = false) => {
    setBusy(true);
    api
      .recommendations(localDay(), force)
      .then((r) => setReco(r.blocks.filter((b) => b.tracks.length > 0)))
      .catch(() => setReco([]))
      .finally(() => setBusy(false));
  };
  // профиль вкуса считается в фоне; обновляем при смене истории и числа треков
  useEffect(() => {
    if (tracks.length) loadReco(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks.length, historyVersion]);

  const recoTitle = (b: RecoBlock) => {
    switch (b.kind) {
      case 'daily':
        return t('reco_daily');
      case 'artist':
        return t('reco_artist', { p: b.param ?? '' });
      case 'genre':
        return t('reco_genre', { p: b.param ?? '' });
      case 'forgotten':
        return t('reco_forgotten');
      default:
        return t('reco_new');
    }
  };

  const saveAsPlaylist = async (b: RecoBlock) => {
    const id = await api.createPlaylist(recoTitle(b));
    const ids = b.tracks.filter((x) => x.id > 0).map((x) => x.id).slice(0, 100);
    const r = await api.addTracksToPlaylist(id, ids);
    await useApp.getState().reloadPlaylists();
    showToast(t('toast_bulk', { added: r.added, skipped: r.skipped }));
  };

  if (!tracks.length) {
    return (
      <div className="page home">
        <div className="hero-empty">
          <h1>{t('empty_library_title')}</h1>
          <p>{t('empty_library_text')}</p>
          <button className="btn" onClick={() => setSettingsOpen(true)}>
            <Folder /> {t('add_folder')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page home scroll">
      <h1 className="page-title">{t('welcome')}</h1>

      {reco.length > 0 && (
        <section className="reco">
          <div className="reco-head">
            <h2 className="section-title">
              <Sparkle /> {t('reco_title')}
            </h2>
            <button className="btn ghost small" disabled={busy} onClick={() => loadReco(true)}>
              {t('reco_refresh')}
            </button>
          </div>
          {reco.map((b) => (
            <div key={b.id} className="reco-block">
              <div className="reco-block-head">
                <h3 className="reco-title">{recoTitle(b)}</h3>
                <div className="spacer" />
                <button className="btn small" onClick={() => playQueue(b.tracks, 0)}>
                  <Play /> {t('play_all')}
                </button>
                <button className="btn ghost small" onClick={() => saveAsPlaylist(b)}>
                  <Plus /> {t('reco_save')}
                </button>
              </div>
              <div className="h-scroll">
                {b.tracks.slice(0, 20).map((tr, i) => (
                  <Card key={`${b.id}-${tr.id}`} track={tr} onPlay={() => playQueue(b.tracks, i)} />
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      <h2 className="section-title">{t('recently_added')}</h2>
      <div className="h-scroll">
        {recent.map((tr, i) => (
          <Card key={tr.id} track={tr} onPlay={() => playQueue(recent, i)} />
        ))}
      </div>

      {favs.length > 0 && (
        <>
          <h2 className="section-title">{t('favorites')}</h2>
          <div className="h-scroll">
            {favs.map((tr, i) => (
              <Card key={tr.id} track={tr} onPlay={() => playQueue(favs, i)} />
            ))}
          </div>
        </>
      )}

      {playlists.length > 0 && (
        <>
          <h2 className="section-title">{t('your_playlists')}</h2>
          <div className="chips">
            {playlists.map((p) => (
              <button key={p.id} className="chip" onClick={() => setPage('playlists')}>
                {p.name} <span className="chip-n">{p.count}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
