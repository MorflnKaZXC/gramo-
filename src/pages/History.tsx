import { useCallback, useEffect, useMemo, useState } from 'react';
import { Cover } from '../components/Cover';
import { Clock, Play, Trash } from '../components/icons';
import { useConfirm } from '../components/overlays';
import { VList } from '../components/VList';
import { api } from '../lib/api';
import { fmtClock, fmtDay, fmtTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { HistEntry, Track } from '../lib/types';

type Item = { kind: 'head'; day: string; entries: HistEntry[] } | { kind: 'row'; e: HistEntry; day: HistEntry[]; i: number };

function toTrack(e: HistEntry, tracks: Map<number, Track>): Track {
  const lib = e.trackId ? tracks.get(e.trackId) : undefined;
  if (lib) return lib;
  return {
    id: e.trackId ?? -1 - Math.abs(hash(e.path)),
    path: e.path,
    source: e.source,
    remoteId: e.remoteId,
    title: e.title,
    artist: e.artist,
    album: e.album,
    genre: e.genre,
    durationMs: e.durationMs,
    coverUrl: e.coverUrl,
    webUrl: e.webUrl,
    favorite: false,
    addedAt: 0,
  };
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

export function HistoryPage() {
  const t = useT();
  const lang = useApp((s) => s.settings.language);
  const version = useApp((s) => s.historyVersion);
  const libTracks = useApp((s) => s.tracks);
  const playQueue = usePlayer((s) => s.playQueue);
  const ask = useConfirm((s) => s.ask);
  const [all, setAll] = useState<HistEntry[] | null>(null);

  const load = useCallback(() => {
    api.historyAll().then(setAll).catch(() => setAll([]));
  }, []);
  useEffect(load, [load, version]);

  const byId = useMemo(() => new Map(libTracks.map((x) => [x.id, x])), [libTracks]);

  // Блоки по дням: новые сверху; внутри дня — тоже от новых к старым
  const days = useMemo(() => {
    const m = new Map<string, HistEntry[]>();
    for (const e of all ?? []) {
      const g = m.get(e.day);
      if (g) g.push(e);
      else m.set(e.day, [e]);
    }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, es]) => ({ day, entries: es.sort((a, b) => b.ts - a.ts) }));
  }, [all]);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const d of days) {
      out.push({ kind: 'head', day: d.day, entries: d.entries });
      d.entries.forEach((e, i) => out.push({ kind: 'row', e, day: d.entries, i }));
    }
    return out;
  }, [days]);

  const playDay = (entries: HistEntry[]) => {
    const list = [...entries].reverse().map((e) => toTrack(e, byId)); // в хронологическом порядке
    if (list.length) playQueue(list, 0);
  };

  const clearDay = async (day: string) => {
    if (!(await ask(t('h_clear_day_q', { day: fmtDay(day, lang) })))) return;
    await api.historyClearDay(day);
    load();
  };

  const clearAll = async () => {
    if (!(await ask(t('h_clear_all_q')))) return;
    await api.historyClearAll();
    load();
  };

  if (all && !all.length) {
    return (
      <div className="page">
        <div className="page-head">
          <h1 className="page-title">{t('nav_history')}</h1>
        </div>
        <div className="empty">
          <Clock /> {t('h_empty')}
        </div>
      </div>
    );
  }

  return (
    <div className="page history">
      <div className="page-head">
        <h1 className="page-title">{t('nav_history')}</h1>
        <button className="btn ghost small" onClick={clearAll} disabled={!all?.length}>
          <Trash /> {t('h_clear_all')}
        </button>
      </div>
      <div className="tab-body">
        <VList
          items={items}
          rowHeight={(it) => (it.kind === 'head' ? 64 : 60)}
          render={(it) =>
            it.kind === 'head' ? (
              <div className="day-head">
                <div>
                  <div className="day-title">{fmtDay(it.day, lang)}</div>
                  <div className="muted small">{t('songs_count', { n: it.entries.length })}</div>
                </div>
                <div className="spacer" />
                <button className="btn small" onClick={() => playDay(it.entries)}>
                  <Play /> {t('h_play_day')}
                </button>
                <button className="btn ghost small" onClick={() => clearDay(it.day)}>
                  {t('h_clear_day')}
                </button>
              </div>
            ) : (
              <div
                className="row"
                onDoubleClick={() => playQueue([toTrack(it.e, byId)], 0)}
              >
                <button className="row-lead" onClick={() => playQueue([toTrack(it.e, byId)], 0)} aria-label={t('play')}>
                  <Cover track={toTrack(it.e, byId)} className="row-cover" />
                  <Play className="row-play" />
                </button>
                <div className="row-main">
                  <div className="row-title">{it.e.title}</div>
                  <div className="row-sub">{it.e.artist || t('unknown_artist')}</div>
                </div>
                <div className="row-album">{it.e.album || '—'}</div>
                <div className="row-time">{fmtClock(it.e.ts)}</div>
                <div className="row-time">{it.e.durationMs ? fmtTime(it.e.durationMs / 1000) : ''}</div>
              </div>
            )
          }
        />
      </div>
    </div>
  );
}
