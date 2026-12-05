import { memo, useEffect, useRef, useState } from 'react';
import { bulkPlaylistMenu, trackMenu } from '../lib/actions';
import { api } from '../lib/api';
import { fmtTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { Track } from '../lib/types';
import { Cover } from './Cover';
import { Check, Heart, HeartFill, More, Play } from './icons';
import { VList } from './VList';

export const MAX_BULK = 100;

interface RowProps {
  track: Track;
  index: number;
  playing: boolean;
  fav: boolean;
  onPlay: () => void;
  playlistId?: number;
  onChanged?: () => void;
  selecting: boolean;
  selected: boolean;
  onToggle: (e: { shiftKey: boolean }) => void;
}

const Row = memo(function Row({ track, index, playing, fav, onPlay, playlistId, onChanged, selecting, selected, onToggle }: RowProps) {
  const t = useT();
  const toggleFav = useApp((s) => s.toggleFav);
  return (
    <div
      className={`row ${playing ? 'is-playing' : ''} ${selecting ? 'selecting' : ''} ${selected ? 'selected' : ''}`}
      onClick={selecting ? (e) => onToggle(e) : undefined}
      onDoubleClick={selecting ? undefined : onPlay}
      onContextMenu={(e) => {
        e.preventDefault();
        trackMenu(e, track, { playlistId, onChanged });
      }}
    >
      {selecting && (
        <span className={`check ${selected ? 'on' : ''}`} aria-checked={selected} role="checkbox">
          {selected && <Check />}
        </span>
      )}
      <button
        className="row-lead"
        onClick={(e) => {
          if (selecting) {
            e.stopPropagation();
            onToggle(e);
          } else onPlay();
        }}
        aria-label={t('play')}
      >
        <Cover track={track} className="row-cover" />
        <span className="row-index">{index + 1}</span>
        <span className="row-eq" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <Play className="row-play" />
      </button>
      <div className="row-main">
        <div className="row-title">{track.title}</div>
        <div className="row-sub">{track.artist || t('unknown_artist')}</div>
      </div>
      <div className="row-album">{track.album || '—'}</div>
      <button
        className={`icon-btn row-fav ${fav ? 'on' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          toggleFav(track);
        }}
        title={fav ? t('favorite_remove') : t('favorite_add')}
      >
        {fav ? <HeartFill /> : <Heart />}
      </button>
      <div className="row-time">{track.durationMs ? fmtTime(track.durationMs / 1000) : ''}</div>
      <button
        className="icon-btn row-more"
        onClick={(e) => {
          e.stopPropagation();
          trackMenu(e, track, { playlistId, onChanged });
        }}
        title="…"
      >
        <More />
      </button>
    </div>
  );
});

interface Props {
  tracks: Track[];
  playlistId?: number;
  onChanged?: () => void;
  empty?: string;
  selectable?: boolean;
}

export function TrackList({ tracks, playlistId, onChanged, empty, selectable = true }: Props) {
  const t = useT();
  const favIds = useApp((s) => s.favIds);
  const showToast = useApp((s) => s.showToast);
  const curId = usePlayer((s) => s.queue[s.index]?.id);
  const curPath = usePlayer((s) => s.queue[s.index]?.path);
  const playQueue = usePlayer((s) => s.playQueue);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const anchor = useRef<number | null>(null);

  // Esc отменяет режим выбора
  useEffect(() => {
    if (!selecting) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSelecting(false);
        setSel(new Set());
        anchor.current = null;
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [selecting]);

  if (!tracks.length) return <div className="empty">{empty ?? t('empty_list')}</div>;

  const exit = () => {
    setSelecting(false);
    setSel(new Set());
    anchor.current = null;
  };

  // Shift+клик выделяет диапазон; всего не больше 100 треков
  const toggle = (i: number, e: { shiftKey: boolean }) => {
    const tr = tracks[i];
    if (tr.id <= 0) return;
    const next = new Set(sel);
    if (e.shiftKey && anchor.current !== null) {
      const a = Math.min(anchor.current, i);
      const b = Math.max(anchor.current, i);
      for (let k = a; k <= b; k++) {
        if (tracks[k].id <= 0) continue;
        if (next.size >= MAX_BULK) {
          showToast(t('toast_max_select', { n: MAX_BULK }));
          break;
        }
        next.add(tracks[k].id);
      }
    } else if (next.has(tr.id)) {
      next.delete(tr.id);
    } else if (next.size >= MAX_BULK) {
      showToast(t('toast_max_select', { n: MAX_BULK }));
      return;
    } else {
      next.add(tr.id);
    }
    anchor.current = i;
    setSel(next);
  };

  const selectAll = () => {
    const ids = tracks.filter((x) => x.id > 0).slice(0, MAX_BULK).map((x) => x.id);
    if (tracks.length > MAX_BULK) showToast(t('toast_max_select', { n: MAX_BULK }));
    setSel(new Set(ids));
  };

  const removeSelected = async () => {
    if (!playlistId) return;
    for (const id of sel) await api.removeFromPlaylist(playlistId, id);
    await useApp.getState().reloadPlaylists();
    exit();
    onChanged?.();
  };

  return (
    <div className="tl">
      {selectable && (
        <div className="tl-bar">
          {!selecting ? (
            <button className="btn ghost small" onClick={() => setSelecting(true)}>
              {t('select')}
            </button>
          ) : (
            <>
              <span className="muted small tl-count">{t('selected_n', { n: sel.size, max: MAX_BULK })}</span>
              <button className="btn ghost small" onClick={selectAll}>
                {t('select_all')}
              </button>
              <button
                className="btn small"
                disabled={!sel.size}
                onClick={(e) => bulkPlaylistMenu(e, async () => [...sel], exit)}
              >
                {t('add_to_playlist')}
              </button>
              {playlistId && (
                <button className="btn ghost small" disabled={!sel.size} onClick={removeSelected}>
                  {t('remove_from_playlist')}
                </button>
              )}
              <button className="btn ghost small" disabled={!sel.size} onClick={() => setSel(new Set())}>
                {t('deselect')}
              </button>
              <button className="btn ghost small" onClick={exit}>
                {t('cancel')}
              </button>
            </>
          )}
        </div>
      )}
      <VList
        items={tracks}
        rowHeight={60}
        render={(tr, i) => (
          <Row
            track={tr}
            index={i}
            playing={tr.id === curId && tr.path === curPath}
            fav={favIds.has(tr.id)}
            onPlay={() => playQueue(tracks, i)}
            playlistId={playlistId}
            onChanged={onChanged}
            selecting={selecting}
            selected={sel.has(tr.id)}
            onToggle={(e) => toggle(i, e)}
          />
        )}
      />
    </div>
  );
}
