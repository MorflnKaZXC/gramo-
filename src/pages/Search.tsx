import { useEffect, useMemo, useRef, useState } from 'react';
import { Cover } from '../components/Cover';
import { Check, Download, External, Play, Plus, Search } from '../components/icons';
import { TrackList } from '../components/TrackList';
import { addOnlineTrack, downloadOnlineTrack, openSource } from '../lib/actions';
import { fmtTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import { OnlineTrack, onlineToTrack, PROVIDERS, searchAll, SearchOutcome } from '../providers';
import { tr } from '../lib/i18n';

const norm = (s: string) => s.toLowerCase();

function OnlineRow({ o, inLibrary, list }: { o: OnlineTrack; inLibrary: boolean; list: OnlineTrack[] }) {
  const t = useT();
  const prov = PROVIDERS.find((p) => p.id === o.source);
  const progress = useApp((s) => s.downloads[`${o.source}:${o.id}`]);
  const playQueue = usePlayer((s) => s.playQueue);
  const showToast = useApp((s) => s.showToast);
  const track = useMemo(() => onlineToTrack(o), [o]);

  const play = () => {
    if (!o.canStream) {
      showToast(tr('toast_no_stream'));
      openSource(o);
      return;
    }
    const playable = list.filter((x) => x.canStream).map(onlineToTrack);
    playQueue(playable, Math.max(0, playable.findIndex((x) => x.path === track.path)));
  };

  return (
    <div className="row online-row" onDoubleClick={play}>
      <button className="row-lead" onClick={play}>
        <Cover track={track} className="row-cover" />
        <Play className="row-play" />
      </button>
      <div className="row-main">
        <div className="row-title">{o.title}</div>
        <div className="row-sub">{o.artist || '—'}</div>
      </div>
      <div className="row-album">
        <span className="badge">{prov?.name ?? o.source}</span>
        {o.license && <span className="badge ghost" title={o.license}>CC</span>}
      </div>
      <div className="row-actions">
        {o.canStream && (
          <button className="icon-btn" disabled={inLibrary} onClick={() => addOnlineTrack(o)} title={inLibrary ? t('in_library_badge') : t('add_to_library')}>
            {inLibrary ? <Check /> : <Plus />}
          </button>
        )}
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
  const tracks = useApp((s) => s.tracks);
  const providers = useApp((s) => s.settings.providers);
  const [online, setOnline] = useState<SearchOutcome | null>(null);
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);

  const local = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return [];
    return tracks.filter((x) => norm(`${x.title} ${x.artist} ${x.album}`).includes(q));
  }, [query, tracks]);

  const inLib = useMemo(() => new Set(tracks.map((x) => x.path)), [tracks]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setOnline(null);
      setLoading(false);
      return;
    }
    const id = ++reqId.current;
    setLoading(true);
    const h = window.setTimeout(async () => {
      const res = await searchAll(q);
      if (id === reqId.current) {
        setOnline(res);
        setLoading(false);
      }
    }, 450);
    return () => window.clearTimeout(h);
  }, [query, providers]);

  const anyProvider = Object.values(providers).some(Boolean);
  const errMsg = (m: string) => (m === 'need_key' ? t('need_key') : m);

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
      </div>

      <div className="search-body scroll">
        {online?.offline && <div className="banner">{t('offline_banner')}</div>}

        {local.length > 0 && (
          <>
            <h2 className="section-title">{t('in_library')} · {local.length}</h2>
            <div className="local-results" style={{ height: Math.min(local.length, 7) * 60 }}>
              <TrackList tracks={local.slice(0, 200)} />
            </div>
          </>
        )}

        {query.trim().length >= 2 && (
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
              {online?.tracks.map((o) => (
                <OnlineRow key={`${o.source}:${o.id}`} o={o} list={online.tracks} inLibrary={inLib.has(`${o.source}:${o.id}`)} />
              ))}
            </div>
            {online && !loading && anyProvider && online.tracks.length === 0 && local.length === 0 && (
              <div className="empty">{t('no_results')}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
