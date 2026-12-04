import { memo } from 'react';
import { trackMenu } from '../lib/actions';
import { fmtTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import type { Track } from '../lib/types';
import { Cover } from './Cover';
import { Heart, HeartFill, More, Play } from './icons';
import { VList } from './VList';

interface RowProps {
  track: Track;
  index: number;
  playing: boolean;
  fav: boolean;
  onPlay: () => void;
  playlistId?: number;
  onChanged?: () => void;
}

const Row = memo(function Row({ track, index, playing, fav, onPlay, playlistId, onChanged }: RowProps) {
  const t = useT();
  const toggleFav = useApp((s) => s.toggleFav);
  return (
    <div
      className={`row ${playing ? 'is-playing' : ''}`}
      onDoubleClick={onPlay}
      onContextMenu={(e) => {
        e.preventDefault();
        trackMenu(e, track, { playlistId, onChanged });
      }}
    >
      <button className="row-lead" onClick={onPlay} aria-label={t('play')}>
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
        onClick={() => toggleFav(track)}
        title={fav ? t('favorite_remove') : t('favorite_add')}
      >
        {fav ? <HeartFill /> : <Heart />}
      </button>
      <div className="row-time">{track.durationMs ? fmtTime(track.durationMs / 1000) : ''}</div>
      <button className="icon-btn row-more" onClick={(e) => trackMenu(e, track, { playlistId, onChanged })} title="…">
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
}

export function TrackList({ tracks, playlistId, onChanged, empty }: Props) {
  const t = useT();
  const favIds = useApp((s) => s.favIds);
  const curId = usePlayer((s) => s.queue[s.index]?.id);
  const curPath = usePlayer((s) => s.queue[s.index]?.path);
  const playQueue = usePlayer((s) => s.playQueue);

  if (!tracks.length) return <div className="empty">{empty ?? t('empty_list')}</div>;
  return (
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
        />
      )}
    />
  );
}
