import { useMemo, useState } from 'react';
import { Cover } from '../components/Cover';
import { Back, Play } from '../components/icons';
import { TrackList } from '../components/TrackList';
import { VList } from '../components/VList';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { Track } from '../lib/types';

type Tab = 'tracks' | 'albums' | 'artists' | 'favorites';
interface Group {
  key: string;
  title: string;
  sub: string;
  tracks: Track[];
}

function group(tracks: Track[], by: 'album' | 'artist', unknown: string): Group[] {
  const m = new Map<string, Group>();
  for (const t of tracks) {
    const name = by === 'album' ? t.album : t.artist;
    const key = by === 'album' ? `${t.album}\u0000${t.artist}` : t.artist;
    let g = m.get(key);
    if (!g) {
      g = { key, title: name || unknown, sub: by === 'album' ? t.artist : '', tracks: [] };
      m.set(key, g);
    }
    g.tracks.push(t);
  }
  return [...m.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function LibraryPage() {
  const t = useT();
  const tracks = useApp((s) => s.tracks);
  const favIds = useApp((s) => s.favIds);
  const playQueue = usePlayer((s) => s.playQueue);
  const [tab, setTab] = useState<Tab>('tracks');
  const [filter, setFilter] = useState('');
  const [detail, setDetail] = useState<Group | null>(null);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? tracks.filter((x) => `${x.title} ${x.artist} ${x.album}`.toLowerCase().includes(q)) : tracks;
  }, [tracks, filter]);
  const favs = useMemo(() => filtered.filter((x) => favIds.has(x.id)), [filtered, favIds]);
  const albums = useMemo(() => (tab === 'albums' ? group(filtered, 'album', t('unknown_album')) : []), [tab, filtered, t]);
  const artists = useMemo(() => (tab === 'artists' ? group(filtered, 'artist', t('unknown_artist')) : []), [tab, filtered, t]);

  const TABS: [Tab, string][] = [
    ['tracks', t('tracks')],
    ['albums', t('albums')],
    ['artists', t('artists')],
    ['favorites', t('favorites')],
  ];

  if (detail) {
    return (
      <div className="page">
        <div className="detail-head">
          <button className="icon-btn" onClick={() => setDetail(null)} title={t('back')}>
            <Back />
          </button>
          <Cover track={detail.tracks[0]} className="detail-cover" eager />
          <div>
            <h1 className="page-title">{detail.title}</h1>
            <div className="muted">
              {detail.sub && `${detail.sub} · `}
              {t('songs_count', { n: detail.tracks.length })}
            </div>
          </div>
          <div className="spacer" />
          <button className="btn" onClick={() => playQueue(detail.tracks, 0)}>
            <Play /> {t('play_all')}
          </button>
        </div>
        <TrackList tracks={detail.tracks} />
      </div>
    );
  }

  const groups = tab === 'albums' ? albums : artists;
  return (
    <div className="page">
      <div className="page-head">
        <h1 className="page-title">{t('nav_library')}</h1>
        <input className="input filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('filter')} />
      </div>
      <div className="tabs">
        {TABS.map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      <div className="tab-body" key={tab}>
        {tab === 'tracks' && <TrackList tracks={filtered} empty={t('empty_library_text')} />}
        {tab === 'favorites' && <TrackList tracks={favs} />}
        {(tab === 'albums' || tab === 'artists') && (
          <VList
            items={groups}
            rowHeight={64}
            render={(g) => (
              <button className="row group-row" onClick={() => setDetail(g)}>
                <Cover track={g.tracks[0]} className="row-cover static" />
                <div className="row-main">
                  <div className="row-title">{g.title}</div>
                  <div className="row-sub">
                    {g.sub && `${g.sub} · `}
                    {t('songs_count', { n: g.tracks.length })}
                  </div>
                </div>
                <span
                  className="icon-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    playQueue(g.tracks, 0);
                  }}
                  title={t('play_all')}
                >
                  <Play />
                </span>
              </button>
            )}
          />
        )}
      </div>
    </div>
  );
}
