import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { fmtTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { usePlayer } from '../lib/player';
import { useApp } from '../lib/store';
import { Cover } from './Cover';
import { Toggle } from './Toggle';
import { Chevron, Close, Heart, HeartFill } from './icons';
import { Controls, ProgressBar } from './PlayerBar';

interface LrcLine {
  time: number;
  text: string;
}

function parseLrc(src: string): LrcLine[] | null {
  const out: LrcLine[] = [];
  for (const raw of src.split(/\r?\n/)) {
    const m = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!m.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const x of m) out.push({ time: parseInt(x[1]) * 60 + parseFloat(x[2]), text });
  }
  return out.length > 2 ? out.sort((a, b) => a.time - b.time) : null;
}

function Lyrics({ trackId }: { trackId: number }) {
  const t = useT();
  const [text, setText] = useState<string | null | undefined>(undefined);
  const position = usePlayer((s) => s.position);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(undefined);
    if (trackId < 0) return setText(null);
    api.getLyrics(trackId).then(setText).catch(() => setText(null));
  }, [trackId]);

  const lrc = useMemo(() => (text ? parseLrc(text) : null), [text]);
  let active = -1;
  if (lrc) for (let i = 0; i < lrc.length && lrc[i].time <= position + 0.2; i++) active = i;

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);

  if (text === undefined) return <div className="empty" />;
  if (!text) return <div className="empty">{t('no_lyrics')}</div>;
  if (lrc)
    return (
      <div className="lyrics synced">
        {lrc.map((l, i) => (
          <div key={i} ref={i === active ? activeRef : undefined} className={`lyric-line ${i === active ? 'active' : i < active ? 'past' : ''}`}>
            {l.text || '♪'}
          </div>
        ))}
      </div>
    );
  return <div className="lyrics plain">{text}</div>;
}

function Queue() {
  const t = useT();
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playIndex = usePlayer((s) => s.playIndex);
  const remove = usePlayer((s) => s.removeFromQueue);
  const clear = usePlayer((s) => s.clearQueue);
  const autoplay = useApp((s) => s.settings.autoplay);
  const patch = useApp((s) => s.patchSettings);
  const curRef = useRef<HTMLDivElement>(null);
  useEffect(() => curRef.current?.scrollIntoView({ block: 'nearest' }), [index]);
  if (!queue.length) return <div className="empty">{t('queue_empty')}</div>;
  return (
    <div className="queue">
      <div className="queue-head">
        <span>{t('queue')} · {queue.length}</span>
        <span className="autoplay" title={t('s_autoplay_hint')}>
          <span className="muted small">{t('s_autoplay')}</span>
          <Toggle on={autoplay} onChange={(v) => patch({ autoplay: v })} label={t('s_autoplay')} />
        </span>
        <button className="btn ghost small" onClick={clear}>
          {t('clear_queue')}
        </button>
      </div>
      <div className="queue-list">
        {queue.map((tr, i) => (
          <div
            key={`${tr.path}-${i}`}
            ref={i === index ? curRef : undefined}
            className={`queue-item ${i === index ? 'current' : ''} ${i < index ? 'past' : ''}`}
            style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}
            onDoubleClick={() => playIndex(i)}
          >
            <Cover track={tr} className="queue-cover" />
            <div className="row-main" onClick={() => playIndex(i)}>
              <div className="row-title">{tr.title}</div>
              <div className="row-sub">{tr.artist || t('unknown_artist')}</div>
            </div>
            <span className="row-time">{tr.durationMs ? fmtTime(tr.durationMs / 1000) : ''}</span>
            {i !== index && (
              <button className="icon-btn" onClick={() => remove(i)} aria-label="Remove">
                <Close />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function NowPlaying() {
  const t = useT();
  const open = useApp((s) => s.nowOpen);
  const setOpen = useApp((s) => s.setNowOpen);
  const track = usePlayer((s) => s.queue[s.index] ?? null);
  const favIds = useApp((s) => s.favIds);
  const toggleFav = useApp((s) => s.toggleFav);
  const [tab, setTab] = useState<'queue' | 'lyrics'>('queue');
  const fav = track ? favIds.has(track.id) : false;

  return (
    <section className={`now ${open ? 'open' : ''}`} aria-hidden={!open}>
      {open && (
        <>
          <button className="now-close icon-btn" onClick={() => setOpen(false)} title={t('back')}>
            <Chevron />
          </button>
          <div className="now-left">
            <Cover track={track} className="now-cover" eager />
            <div className="now-info">
              <div className="now-title-row">
                <div>
                  <h1 className="now-title">{track?.title ?? t('nothing_playing')}</h1>
                  <div className="now-artist">{track ? track.artist || t('unknown_artist') : ''}</div>
                  {track?.album && <div className="now-album">{track.album}</div>}
                </div>
                {track && track.id > 0 && (
                  <button className={`icon-btn big ${fav ? 'on' : ''}`} onClick={() => toggleFav(track)}>
                    {fav ? <HeartFill /> : <Heart />}
                  </button>
                )}
              </div>
              <ProgressBar />
              <Controls large />
            </div>
          </div>
          <div className="now-right">
            <div className="tabs">
              <button className={`tab ${tab === 'queue' ? 'active' : ''}`} onClick={() => setTab('queue')}>
                {t('queue')}
              </button>
              <button className={`tab ${tab === 'lyrics' ? 'active' : ''}`} onClick={() => setTab('lyrics')}>
                {t('lyrics')}
              </button>
            </div>
            <div className="now-panel" key={tab}>
              {tab === 'queue' ? <Queue /> : track ? <Lyrics trackId={track.id} /> : <div className="empty">{t('no_lyrics')}</div>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
