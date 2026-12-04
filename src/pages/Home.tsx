import { useMemo } from 'react';
import { Cover } from '../components/Cover';
import { Folder, Play } from '../components/icons';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { Track } from '../lib/types';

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
  const playQueue = usePlayer((s) => s.playQueue);

  const recent = useMemo(() => [...tracks].sort((a, b) => b.addedAt - a.addedAt || b.id - a.id).slice(0, 18), [tracks]);
  const favs = useMemo(() => tracks.filter((x) => favIds.has(x.id)).slice(0, 18), [tracks, favIds]);

  if (!tracks.length) {
    return (
      <div className="page home">
        <div className="hero-empty">
          <h1>{t('empty_library_title')}</h1>
          <p>{t('empty_library_text')}</p>
          <button className="btn" onClick={() => setPage('settings')}>
            <Folder /> {t('add_folder')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page home scroll">
      <h1 className="page-title">{t('welcome')}</h1>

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
