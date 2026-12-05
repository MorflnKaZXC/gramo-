import { useEffect, useMemo, useRef, useState } from 'react';
import { Cover } from '../components/Cover';
import { Check, Download, External, Play, Plus, Search } from '../components/icons';
import { TrackList, MAX_BULK } from '../components/TrackList';
import { addOnlineToLibrary, addOnlineTrack, bulkPlaylistMenu, downloadOnlineTrack, openSource } from '../lib/actions';
import { api } from '../lib/api';
import { fmtTime } from '../lib/format';
import { tr, useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import { fieldPass, norm, parseQuery } from '../lib/text';
import type { Track } from '../lib/types';
import { OnlineTrack, onlineToTrack, PROVIDERS, searchAll, SearchOutcome } from '../providers';

type Filter = 'all' | 'tracks' | 'artists' | 'albums' | 'source';

interface Grp {
  key: string;
  title: string;
  sub: string;
  tracks: Track[];
}

function groupBy(tracks: Track[], by: 'artist' | 'album', unknown: string): Grp[] {
  const m = new Map<string, Grp>();
  for (const x of tracks) {
    const name = by === 'artist' ? x.artist : x.album;
    if (!name) continue;
    const k = norm(by === 'album' ? `${x.album}|${x.artist}` : x.artist);
    let g = m.get(k);
    if (!g) {
      g = { key: k, title: name || unknown, sub: by === 'album' ? x.artist : '', tracks: [] };
      m.set(k, g);
    }
    g.tracks.push(x);
  }
  return [...m.values()].sort((a, b) => b.tracks.length - a.tracks.length);
}

function OnlineRow({
  o,
  inLibrary,
  list,
  selecting,
  selected,
  onToggle,
}: {
  o: OnlineTrack;
  inLibrary: boolean;
  list: OnlineTrack[];
  selecting: boolean;
  selected: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const progress = useApp((s) => s.downloads[`${o.source}:${o.id}`]);
  const playQueue = usePlayer((s) => s.playQueue);
  const showToast = useApp((s) => s.showToast);
  const track = useMemo(() => onlineToTrack(o), [o]);
  const nameOf = (id: string) => PROVIDERS.find((p) => p.id === id)?.name ?? id;

  const play = () => {
    if (selecting) return onToggle();
    if (!o.canStream) {
      showToast(tr('toast_no_stream'));
      openSource(o);
      return;
    }
    const playable = list.filter((x) => x.canStream).map(onlineToTrack);
    playQueue(playable, Math.max(0, playable.findIndex((x) => x.path === track.path)));
  };

  return (
    <div className={`row online-row ${selecting ? 'selecting' : ''} ${selected ? 'selected' : ''}`} onDoubleClick={selecting ? undefined : play} onClick={selecting ? onToggle : undefined}>
      {selecting && (
        <span className={`check ${selected ? 'on' : ''}`} role="checkbox" aria-checked={selected}>
          {selected && <Check />}
        </span>
      )}
      <button
        className="row-lead"
        onClick={(e) => {
          e.stopPropagation();
          play();
        }}
      >
        <Cover track={track} className="row-cover" />
        <Play className="row-play" />
      </button>
      <div className="row-main">
        <div className="row-title">{o.title}</div>
        <div className="row-sub">{o.artist || '—'}</div>
      </div>
      <div className="row-album">
        <span className="badge" title={t('source')}>{nameOf(o.source)}</span>
        {o.alsoFrom?.map((a) => (
          <span key={a.source} className="badge ghost" title={t('also_from')}>
            {nameOf(a.source)}
          </span>
        ))}
        {o.license && (
          <span className="badge ghost" title={o.license}>
            CC
          </span>
        )}
        {(o.previewOnly || !o.canStream) && <span className="badge ghost">{o.previewOnly ? t('preview_30') : t('preview_only')}</span>}
      </div>
      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" disabled={inLibrary} onClick={() => addOnlineTrack(o)} title={inLibrary ? t('in_library_badge') : t('add_to_library')}>
          {inLibrary ? <Check /> : <Plus />}
        </button>
        {o.canDownload && (
          <button className="icon-btn" disabled={progress !== undefined} onClick={() => downloadOnlineTrack(o)} title={t('download')}>
            {progress !== undefined ? <span className="pct">{Math.round(progress * 100)}</span> : <Download />}
          </button>
        )}
        {o.webUrl && (
          <button className="icon-btn" onClick={() => openSource(o)} title={t('open_source')}>
            <External />
          </button>
        )}
      </div>
      <div className="row-time">{o.durationMs ? fmtTime(o.durationMs / 1000) : ''}</div>
    </div>
  );
}

export function SearchPage() {
  const t = useT();
  const query = useApp((s) => s.searchQuery);
  const setQuery = useApp((s) => s.setSearchQuery);
  const libTracks = useApp((s) => s.tracks);
  const providers = useApp((s) => s.settings.providers);
  const showToast = useApp((s) => s.showToast);
  const playQueue = usePlayer((s) => s.playQueue);

  const [filter, setFilter] = useState<Filter>('all');
  const [sourceId, setSourceId] = useState<string>('local');
  const [localRaw, setLocal] = useState<Track[]>([]);
  const [genreF, setGenreF] = useState('');
  const [durF, setDurF] = useState<'any' | 'short' | 'mid' | 'long'>('any');
  const [sortBy, setSortBy] = useState<'rel' | 'pop' | 'dur'>('rel');
  const [online, setOnline] = useState<SearchOutcome | null>(null);
  const [loading, setLoading] = useState(false);
  const [focus, setFocus] = useState<Grp | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const ctl = useRef<AbortController | null>(null);

  const parsed = useMemo(() => parseQuery(query), [query]);
  const q = parsed.search;

  useEffect(() => {
    if (!selecting) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSelecting(false);
        setSel(new Set());
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [selecting]);

  // Поиск с задержкой 300 мс; устаревший запрос отменяется
  useEffect(() => {
    ctl.current?.abort();
    setFocus(null);
    if (!q) {
      setLocal([]);
      setOnline(null);
      setLoading(false);
      return;
    }
    const c = new AbortController();
    ctl.current = c;
    setLoading(true);
    const h = window.setTimeout(async () => {
      const localP = api.searchLibrary(q).then((r) => {
        if (!c.signal.aborted) setLocal(r);
      }).catch(() => {});
      const onlineP =
        q.length >= 2
          ? searchAll(q, { signal: c.signal })
              .then((r) => {
                if (!c.signal.aborted) setOnline(r);
              })
              .catch(() => {})
          : Promise.resolve();
      await Promise.all([localP, onlineP]);
      if (!c.signal.aborted) setLoading(false);
    }, 300);
    return () => {
      window.clearTimeout(h);
      c.abort();
    };
  }, [q, providers]);

  const inLib = useMemo(() => new Set(libTracks.map((x) => x.path)), [libTracks]);
  const durOk = (ms: number) =>
    durF === 'any' || !ms || (durF === 'short' ? ms < 120_000 : durF === 'mid' ? ms >= 120_000 && ms <= 300_000 : ms > 300_000);
  const pass = (o: { title: string; artist: string; album: string; genre?: string; durationMs: number }) =>
    fieldPass(o, parsed.fields) &&
    durOk(o.durationMs) &&
    (!genreF || !o.genre || o.genre.toLowerCase() === genreF.toLowerCase());
  const local = useMemo(() => {
    const l = localRaw.filter(pass);
    if (sortBy === 'dur') l.sort((a, b) => b.durationMs - a.durationMs);
    return l;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localRaw, parsed, genreF, durF, sortBy]);
  const genres = useMemo(() => {
    const set = new Set<string>();
    for (const x of localRaw) if (x.genre) set.add(x.genre);
    for (const o of online?.tracks ?? []) if (o.genre) set.add(o.genre);
    return [...set].sort((a, b) => a.localeCompare(b)).slice(0, 60);
  }, [localRaw, online]);
  const artists = useMemo(() => groupBy(local, 'artist', t('unknown_artist')), [local, t]);
  const albums = useMemo(() => groupBy(local, 'album', t('unknown_album')), [local, t]);
  const onlineList = useMemo(() => {
    let all = (online?.tracks ?? []).filter(pass);
    if (filter === 'source' && sourceId !== 'local') all = all.filter((o) => o.source === sourceId || o.alsoFrom?.some((a) => a.source === sourceId));
    if (sortBy === 'pop') all = [...all].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    if (sortBy === 'dur') all = [...all].sort((a, b) => b.durationMs - a.durationMs);
    return all;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, filter, sourceId, parsed, genreF, durF, sortBy]);

  const showLocal = filter === 'all' || filter === 'tracks' || (filter === 'source' && sourceId === 'local');
  const showOnline = filter === 'all' || filter === 'tracks' || (filter === 'source' && sourceId !== 'local');
  const showArtists = filter === 'artists';
  const showAlbums = filter === 'albums';

  const anyProvider = Object.values(providers).some(Boolean);
  const errMsg = (m: string) => (m === 'need_key' ? t('need_key') : m === 'timeout' ? t('timeout') : m);
  const noResults =
    q && !loading && local.length === 0 && (online?.tracks.length ?? 0) === 0;

  const FILTERS: [Filter, string][] = [
    ['all', t('f_all')],
    ['tracks', t('tracks')],
    ['artists', t('artists')],
    ['albums', t('albums')],
    ['source', t('source')],
  ];

  const toggleSel = (key: string) => {
    const next = new Set(sel);
    if (next.has(key)) next.delete(key);
    else if (next.size >= MAX_BULK) return showToast(t('toast_max_select', { n: MAX_BULK }));
    else next.add(key);
    setSel(next);
  };
  const exitSel = () => {
    setSelecting(false);
    setSel(new Set());
  };

  // Выбранные онлайн-треки сначала сохраняются в библиотеку, затем добавляются в плейлист
  const resolveIds = async (): Promise<number[]> => {
    const ids: number[] = [];
    for (const o of onlineList) {
      const key = `${o.source}:${o.id}`;
      if (!sel.has(key)) continue;
      ids.push((await addOnlineToLibrary(onlineToTrack(o))).id);
    }
    return ids;
  };

  const groups = showArtists ? artists : albums;

  return (
    <div className="page search">
      <div className="searchbox">
        <Search />
        <input
          id="search-input"
          autoFocus
          className="search-input"
          value={query}
          placeholder={t('search_placeholder')}
          onChange={(e) => setQuery(e.target.value)}
        />
        {loading && <span className="spinner" aria-label={t('searching')} />}
      </div>
      <div className="filters">
        {FILTERS.map(([k, l]) => (
          <button key={k} className={`chip ${filter === k ? 'active' : ''}`} onClick={() => { setFilter(k); setFocus(null); }}>
            {l}
          </button>
        ))}
        {filter === 'source' && (
          <select className="input select" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="local">{t('in_library')}</option>
            {PROVIDERS.filter((p) => providers[p.id]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select className="input select" value={genreF} onChange={(e) => setGenreF(e.target.value)} title={t('f_genre')}>
          <option value="">{t('f_genre')}: {t('f_any')}</option>
          {genres.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <select className="input select" value={durF} onChange={(e) => setDurF(e.target.value as typeof durF)} title={t('f_duration')}>
          <option value="any">{t('f_duration')}: {t('f_any')}</option>
          <option value="short">{t('f_short')}</option>
          <option value="mid">{t('f_mid')}</option>
          <option value="long">{t('f_long')}</option>
        </select>
        <select className="input select" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} title={t('f_sort')}>
          <option value="rel">{t('f_sort')}: {t('f_rel')}</option>
          <option value="pop">{t('f_pop')}</option>
          <option value="dur">{t('f_dur')}</option>
        </select>
        <div className="spacer" />
        {showOnline && onlineList.length > 0 &&
          (!selecting ? (
            <button className="btn ghost small" onClick={() => setSelecting(true)}>
              {t('select')}
            </button>
          ) : (
            <>
              <span className="muted small">{t('selected_n', { n: sel.size, max: MAX_BULK })}</span>
              <button
                className="btn ghost small"
                onClick={() => setSel(new Set(onlineList.slice(0, MAX_BULK).map((o) => `${o.source}:${o.id}`)))}
              >
                {t('select_all')}
              </button>
              <button className="btn small" disabled={!sel.size} onClick={(e) => bulkPlaylistMenu(e, resolveIds, exitSel)}>
                {t('add_to_playlist')}
              </button>
              <button className="btn ghost small" disabled={!sel.size} onClick={() => setSel(new Set())}>
                {t('deselect')}
              </button>
              <button className="btn ghost small" onClick={exitSel}>
                {t('cancel')}
              </button>
            </>
          ))}
      </div>
      {loading && <div className="loadbar" />}

      <div className="search-body scroll">
        {!q && (
          <div className="empty">
            {t('search_hint')}
            <span className="muted small">{t('search_ops_hint')}</span>
          </div>
        )}
        {online?.offline && <div className="banner">{t('offline_banner')}</div>}

        {focus && (
          <>
            <div className="page-head">
              <button className="btn ghost small" onClick={() => setFocus(null)}>
                {t('back')}
              </button>
              <h2 className="section-title">{focus.title}</h2>
              <button className="btn small" onClick={() => playQueue(focus.tracks, 0)}>
                <Play /> {t('play_all')}
              </button>
            </div>
            <div className="local-results" style={{ height: Math.min(focus.tracks.length, 8) * 60 + 36 }}>
              <TrackList tracks={focus.tracks} />
            </div>
          </>
        )}

        {!focus && (showArtists || showAlbums) && groups.length > 0 && (
          <div className="group-list">
            {groups.slice(0, 100).map((g) => (
              <button key={g.key} className="row group-row" onClick={() => setFocus(g)}>
                <Cover track={g.tracks[0]} className="row-cover static" />
                <div className="row-main">
                  <div className="row-title">{g.title}</div>
                  <div className="row-sub">
                    {g.sub && `${g.sub} · `}
                    {t('songs_count', { n: g.tracks.length })}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {!focus && showLocal && local.length > 0 && (
          <>
            <h2 className="section-title">
              {t('in_library')} · {local.length}
            </h2>
            <div className="local-results" style={{ height: Math.min(local.length, 7) * 60 + 36 }}>
              <TrackList tracks={local} />
            </div>
          </>
        )}

        {!focus && showOnline && q.length >= 2 && (
          <>
            <h2 className="section-title">
              {t('online')} {loading && <span className="muted">· {t('searching')}</span>}
            </h2>
            {!anyProvider && <div className="empty">{t('no_providers')}</div>}
            {online?.errors
              .filter((e) => !e.message.startsWith('offline') || !online.offline)
              .map((e) => (
                <div key={e.id} className="banner subtle">
                  {t('provider_error', { name: e.name, msg: errMsg(e.message) })}
                </div>
              ))}
            <div className="online-results">
              {onlineList.map((o) => (
                <OnlineRow
                  key={`${o.source}:${o.id}`}
                  o={o}
                  list={onlineList}
                  inLibrary={inLib.has(`${o.source}:${o.id}`)}
                  selecting={selecting}
                  selected={sel.has(`${o.source}:${o.id}`)}
                  onToggle={() => toggleSel(`${o.source}:${o.id}`)}
                />
              ))}
            </div>
          </>
        )}

        {noResults && <div className="empty">{t('no_results')}</div>}
      </div>
    </div>
  );
}
