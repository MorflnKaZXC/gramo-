import { fmtTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import { Cover } from './Cover';
import { Expand, Heart, HeartFill, Mute, Next, Pause, Play, Prev, Repeat, Repeat1, Shuffle, Volume, VolumeLow } from './icons';
import { Slider } from './Slider';

export function Controls({ large }: { large?: boolean }) {
  const t = useT();
  const playing = usePlayer((s) => s.playing);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const p = usePlayer.getState;
  return (
    <div className={`controls ${large ? 'large' : ''}`}>
      <button className={`icon-btn ${shuffle ? 'on' : ''}`} onClick={() => p().toggleShuffle()} title={t('shuffle')}>
        <Shuffle />
      </button>
      <button className="icon-btn" onClick={() => p().prev()} title={t('prev')}>
        <Prev />
      </button>
      <button className={`play-btn ${playing ? 'is-playing' : ''}`} onClick={() => p().toggle()} title={playing ? t('pause') : t('play')}>
        {playing ? <Pause /> : <Play />}
      </button>
      <button className="icon-btn" onClick={() => p().next()} title={t('next')}>
        <Next />
      </button>
      <button className={`icon-btn ${repeat !== 'off' ? 'on' : ''}`} onClick={() => p().cycleRepeat()} title={t('repeat')}>
        {repeat === 'one' ? <Repeat1 /> : <Repeat />}
      </button>
    </div>
  );
}

export function ProgressBar() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const seek = usePlayer((s) => s.seek);
  return (
    <div className="progress">
      <span className="time">{fmtTime(position)}</span>
      <Slider className="progress-slider" value={position} max={duration || 1} onCommit={seek} label="Seek" />
      <span className="time">{fmtTime(duration)}</span>
    </div>
  );
}

export function PlayerBar() {
  const t = useT();
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const favIds = useApp((s) => s.favIds);
  const toggleFav = useApp((s) => s.toggleFav);
  const nowOpen = useApp((s) => s.nowOpen);
  const setNowOpen = useApp((s) => s.setNowOpen);
  const p = usePlayer.getState;
  const fav = track ? favIds.has(track.id) : false;
  const VolIcon = muted || volume === 0 ? Mute : volume < 0.5 ? VolumeLow : Volume;

  return (
    <footer className="player card">
      <div className="player-left">
        <button className="player-cover-btn" onClick={() => track && setNowOpen(!nowOpen)} aria-label={t('now_playing')}>
          <Cover track={track} className="player-cover" eager />
        </button>
        <div className="player-meta">
          <div className="player-title">{track ? track.title : t('nothing_playing')}</div>
          <div className="player-artist">{track ? track.artist || t('unknown_artist') : ''}</div>
        </div>
        {track && track.id > 0 && (
          <button className={`icon-btn ${fav ? 'on' : ''}`} onClick={() => toggleFav(track)} title={fav ? t('favorite_remove') : t('favorite_add')}>
            {fav ? <HeartFill /> : <Heart />}
          </button>
        )}
      </div>
      <div className="player-center">
        <Controls />
        <ProgressBar />
      </div>
      <div className="player-right">
        <button className={`icon-btn ${nowOpen ? 'on' : ''}`} onClick={() => setNowOpen(!nowOpen)} title={t('now_playing')}>
          <Expand />
        </button>
        <button className="icon-btn" onClick={() => p().toggleMute()} title={t('mute')}>
          <VolIcon />
        </button>
        <Slider className="volume-slider" value={muted ? 0 : volume} onChange={(v) => p().setVolume(v)} label={t('volume')} />
      </div>
    </footer>
  );
}
