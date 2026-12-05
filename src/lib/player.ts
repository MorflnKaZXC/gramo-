import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { create } from 'zustand';
import { getProvider, onlineToTrack, searchAll } from '../providers';
import { api } from './api';
import { Engine } from './engine';
import { resolveFullTrack } from './fulltrack';
import { localDay, shuffled } from './format';
import { tr } from './i18n';
import { useApp } from './store';
import type { Repeat, Track } from './types';

const audio = new Engine();

interface PlayerState {
  queue: Track[];
  index: number;
  playing: boolean;
  loading: boolean;
  position: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: Repeat;
  original: Track[] | null; // порядок очереди до включения shuffle
  current: () => Track | null;
  playQueue: (tracks: Track[], start?: number) => void;
  playIndex: (i: number) => void;
  toggle: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seek: (sec: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  enqueue: (t: Track) => void;
  playNext: (t: Track) => void;
  removeFromQueue: (i: number) => void;
  clearQueue: () => void;
  replaceTrack: (oldPath: string, t: Track) => void;
}

let loadToken = 0;
let errorStreak = 0;

// ───────────── история: сессия прослушивания одного трека ─────────────

interface Session {
  track: Track;
  listened: number; // секунд реального прослушивания
  lastCt: number;
  counted: boolean;
}
let session: Session | null = null;

function sendPlay(t: Track, listenedSec: number, counted: boolean, skipped: boolean) {
  api
    .recordPlay({
      trackId: t.id > 0 ? t.id : null,
      path: t.path,
      source: t.source,
      remoteId: t.remoteId,
      title: t.title,
      artist: t.artist,
      album: t.album,
      genre: t.genre ?? '',
      durationMs: t.durationMs,
      coverUrl: t.coverUrl,
      webUrl: t.webUrl,
      listenedMs: Math.round(listenedSec * 1000),
      counted,
      skipped,
      day: localDay(),
    })
    .then(() => {
      if (counted) useApp.getState().bumpHistory();
    })
    .catch(console.error);
}

function startSession(t: Track) {
  session = { track: t, listened: 0, lastCt: 0, counted: false };
}

/** Закрывает сессию: если трек сменили раньше порога (30 с / половина) — это скип, он снижает вес в профиле вкуса. */
function endSession() {
  const s = session;
  session = null;
  if (s && !s.counted && s.listened >= 1) sendPlay(s.track, s.listened, false, true);
}

function trackProgress() {
  const s = session;
  if (!s || audio.paused) return;
  const ct = audio.currentTime;
  const d = ct - s.lastCt;
  if (d > 0 && d < 2.5) s.listened += d;
  s.lastCt = ct;
  if (!s.counted) {
    const dur = isFinite(audio.duration) ? audio.duration : s.track.durationMs / 1000;
    // прослушивание засчитывается после 30 секунд или половины трека
    if (s.listened >= 30 || (dur > 0 && s.listened >= dur / 2)) {
      s.counted = true;
      sendPlay(s.track, s.listened, true, false);
    }
  }
}

// ───────────── загрузка и воспроизведение ─────────────

async function resolveSrc(t: Track): Promise<string | null> {
  if (t.source === 'local') return convertFileSrc(t.path);
  // превью iTunes/Deezer (30 с) заменяем полной версией — встроенным плеером YouTube, если находим совпадение
  if (t.source === 'itunes' || t.source === 'deezer') {
    const full = await resolveFullTrack(t);
    if (full) return full;
    useApp.getState().showToast(tr('toast_preview_fallback'));
  }
  if (t.streamUrl) return t.streamUrl;
  const p = getProvider(t.source);
  if (!p || !t.remoteId) return null;
  return p.getStreamUrl(t.remoteId);
}

async function load(t: Track) {
  endSession();
  startSession(t);
  const token = ++loadToken;
  usePlayer.setState({ loading: true, position: 0, duration: t.durationMs / 1000 });
  try {
    const src = await resolveSrc(t);
    if (token !== loadToken) return;
    if (!src) {
      // источник не разрешает воспроизведение внутри плеера (например, YouTube) — открываем на сайте
      usePlayer.setState({ loading: false, playing: false });
      audio.pause();
      useApp.getState().showToast(tr('toast_no_stream'));
      if (t.webUrl) openUrl(t.webUrl).catch(() => {});
      return;
    }
    audio.src = src;
    await audio.play();
    errorStreak = 0;
  } catch (e) {
    if (token !== loadToken) return;
    usePlayer.setState({ loading: false, playing: false });
    const msg = String((e as Error)?.message ?? e);
    if (msg.includes('AbortError') || msg.includes('interrupted')) return;
    useApp.getState().showToast(msg.startsWith('offline') ? tr('toast_offline') : tr('toast_play_fail'));
    onTrackError();
  }
}

let errToken = -1;
function onTrackError() {
  if (errToken === loadToken) return; // play() и событие error приходят оба — обрабатываем один раз
  errToken = loadToken;
  const s = usePlayer.getState();
  errorStreak++;
  if (errorStreak < Math.min(s.queue.length, 5) && s.index < s.queue.length - 1) {
    window.setTimeout(() => usePlayer.getState().next(true), 600);
  }
}

// ───────────── автопродолжение ─────────────

let extending = false;

/** Когда очередь закончилась: подбирает похожие треки (исполнитель, жанр, альбом), без повторов подряд. */
async function extendWithSimilar(): Promise<boolean> {
  if (extending) return true;
  extending = true;
  try {
    const s = usePlayer.getState();
    const recent = s.queue.slice(-5).reverse();
    const seeds = recent.map((t) => ({ artist: t.artist, genre: t.genre ?? '', album: t.album }));
    const exclude = s.queue.slice(-80).map((t) => t.id).filter((id) => id > 0);
    let list: Track[] = await api.similarTracks(seeds, exclude, 10).catch(() => [] as Track[]);

    if (!list.length) {
      // в библиотеке ничего похожего — пробуем онлайн-источники по исполнителю
      const artist = recent.find((t) => t.artist)?.artist;
      if (artist) {
        const res = await searchAll(artist, { perProvider: 8, timeoutMs: 6000 }).catch(() => null);
        const seen = new Set(s.queue.map((t) => t.path));
        list = (res?.tracks ?? [])
          .filter((o) => o.canStream)
          .map(onlineToTrack)
          .filter((t) => !seen.has(t.path))
          .slice(0, 8);
      }
    }
    // без повторов подряд
    const last = s.queue[s.queue.length - 1];
    list = list.filter((t, i) => !(i === 0 && last && t.title === last.title && t.artist === last.artist));
    if (!list.length) return false;

    const cur = usePlayer.getState();
    const queue = [...cur.queue, ...list];
    usePlayer.setState({ queue, original: cur.original ? [...cur.original, ...list] : null });
    useApp.getState().showToast(tr('toast_autoplay', { n: list.length }));
    usePlayer.getState().playIndex(cur.queue.length);
    return true;
  } finally {
    extending = false;
  }
}

function stopAtEnd() {
  audio.pause();
  audio.currentTime = 0;
  endSession();
  usePlayer.setState({ position: 0 });
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  position: 0,
  duration: 0,
  volume: 0.8,
  muted: false,
  shuffle: false,
  repeat: 'off',
  original: null,

  current: () => get().queue[get().index] ?? null,

  playQueue(tracks, start = 0) {
    if (!tracks.length) return;
    const { shuffle } = get();
    if (shuffle) {
      const first = tracks[start];
      const rest = shuffled(tracks.filter((_, i) => i !== start));
      set({ queue: [first, ...rest], original: tracks, index: 0 });
    } else {
      set({ queue: tracks, original: null, index: start });
    }
    errorStreak = 0;
    load(get().queue[get().index]);
  },

  playIndex(i) {
    const t = get().queue[i];
    if (!t) return;
    set({ index: i });
    errorStreak = 0;
    load(t);
  },

  toggle() {
    if (!get().current()) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  },

  next(auto = false) {
    const { queue, index, repeat } = get();
    if (!queue.length) return;
    if (auto && repeat === 'one') {
      endSession();
      startSession(queue[index]);
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    if (index < queue.length - 1) {
      get().playIndex(index + 1);
      return;
    }
    if (repeat === 'all') {
      get().playIndex(0);
      return;
    }
    if (useApp.getState().settings.autoplay) {
      extendWithSimilar().then((ok) => {
        if (ok) return;
        if (!auto && get().queue.length > 1) get().playIndex(0);
        else stopAtEnd();
      });
      return;
    }
    if (!auto && queue.length > 1) get().playIndex(0);
    else stopAtEnd();
  },

  prev() {
    const { queue, index, repeat } = get();
    if (!queue.length) return;
    if (audio.currentTime > 3 || (index === 0 && repeat !== 'all')) {
      audio.currentTime = 0;
      return;
    }
    get().playIndex(index > 0 ? index - 1 : queue.length - 1);
  },

  seek(sec) {
    if (!isFinite(audio.duration) && !get().duration) return;
    audio.currentTime = Math.max(0, sec);
    if (session) session.lastCt = audio.currentTime;
    set({ position: audio.currentTime });
  },

  setVolume(v) {
    v = Math.min(1, Math.max(0, v));
    audio.volume = v;
    audio.muted = false;
    set({ volume: v, muted: false });
    useApp.getState().patchSettings({ volume: v });
  },

  toggleMute() {
    audio.muted = !audio.muted;
    set({ muted: audio.muted });
  },

  toggleShuffle() {
    const { shuffle, queue, index, original } = get();
    const cur = queue[index];
    if (!shuffle) {
      if (cur) {
        const played = queue.slice(0, index);
        const rest = shuffled(queue.slice(index + 1));
        set({ shuffle: true, original: queue, queue: [...played, cur, ...rest] });
      } else set({ shuffle: true });
    } else {
      const base = original ?? queue;
      set({
        shuffle: false,
        queue: base,
        original: null,
        index: cur ? Math.max(0, base.findIndex((t) => t.id === cur.id && t.path === cur.path)) : index,
      });
    }
    useApp.getState().patchSettings({ shuffle: get().shuffle });
  },

  cycleRepeat() {
    const next: Repeat = get().repeat === 'off' ? 'all' : get().repeat === 'all' ? 'one' : 'off';
    set({ repeat: next });
    useApp.getState().patchSettings({ repeat: next });
  },

  enqueue(t) {
    const { queue, original } = get();
    set({ queue: [...queue, t], original: original ? [...original, t] : null });
    if (get().index < 0) get().playIndex(0);
  },

  playNext(t) {
    const { queue, index, original } = get();
    if (index < 0) return get().playQueue([t]);
    const q = queue.slice();
    q.splice(index + 1, 0, t);
    set({ queue: q, original: original ? [...original, t] : null });
  },

  removeFromQueue(i) {
    const { queue, index, original } = get();
    if (i === index) return;
    const removed = queue[i];
    set({
      queue: queue.filter((_, k) => k !== i),
      index: i < index ? index - 1 : index,
      original: original ? original.filter((t) => t !== removed) : null,
    });
  },

  clearQueue() {
    const cur = get().current();
    set({ queue: cur ? [cur] : [], index: cur ? 0 : -1, original: null });
  },

  /** Подменяет временный онлайн-трек его версией из библиотеки (после «Добавить в библиотеку»). */
  replaceTrack(oldPath, t) {
    const swap = (list: Track[]) => list.map((x) => (x.path === oldPath ? { ...t, streamUrl: x.streamUrl } : x));
    const { queue, original } = get();
    set({ queue: swap(queue), original: original ? swap(original) : null });
    if (session && session.track.path === oldPath) session.track = t;
  },
}));

// ───────────── события <audio> ─────────────

const hidden = () => !!document.documentElement.dataset.paused;
let lastPosState = 0;

audio.addEventListener('play', () => {
  usePlayer.setState({ playing: true });
  updatePlaybackState();
});
audio.addEventListener('pause', () => {
  usePlayer.setState({ playing: false });
  updatePlaybackState();
});
audio.addEventListener('playing', () => usePlayer.setState({ loading: false }));
audio.addEventListener('waiting', () => usePlayer.setState({ loading: true }));
audio.addEventListener('loadedmetadata', () => {
  if (isFinite(audio.duration)) usePlayer.setState({ duration: audio.duration });
  updatePositionState();
});
audio.addEventListener('durationchange', () => {
  if (isFinite(audio.duration)) usePlayer.setState({ duration: audio.duration });
});
audio.addEventListener('timeupdate', () => {
  trackProgress(); // история считается и при скрытом окне
  // пока окно скрыто в трей, UI не перерисовываем
  if (hidden()) return;
  usePlayer.setState({ position: audio.currentTime });
  if (Date.now() - lastPosState > 5000) {
    lastPosState = Date.now();
    updatePositionState();
  }
});
audio.addEventListener('ended', () => usePlayer.getState().next(true));
audio.addEventListener('error', () => {
  if (!audio.src) return;
  usePlayer.setState({ loading: false, playing: false });
  useApp.getState().showToast(tr('toast_play_fail'));
  onTrackError();
});

// ───────────── Media Session (медиаклавиши Windows / SMTC) ─────────────

function updatePlaybackState() {
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  }
}

function updatePositionState() {
  if (!('mediaSession' in navigator) || !isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      position: Math.min(audio.currentTime, audio.duration),
      playbackRate: audio.playbackRate,
    });
  } catch {
    /* ignore */
  }
}

async function coverFor(t: Track): Promise<string | undefined> {
  if (t.source === 'local' && t.id > 0) {
    const p = await api.getCover(t.id).catch(() => null);
    if (p) return convertFileSrc(p);
  }
  return t.coverUrl ?? undefined;
}

async function onTrackChanged(t: Track | null) {
  if (!t) return;
  const artist = t.artist || tr('unknown_artist');
  api.setTrayTooltip(`${t.title} — ${artist}`).catch(() => {});
  document.title = `${t.title} · ${artist}`;
  const art = await coverFor(t);
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist,
      album: t.album,
      artwork: art ? [{ src: art, sizes: '512x512' }] : [],
    });
  }
  const s = useApp.getState().settings;
  if (s.notifications && !document.hasFocus()) {
    try {
      let ok = await isPermissionGranted();
      if (!ok) ok = (await requestPermission()) === 'granted';
      if (ok) sendNotification({ title: t.title, body: artist });
    } catch {
      /* ignore */
    }
  }
}

let lastKey = '';
usePlayer.subscribe((s) => {
  const t = s.queue[s.index] ?? null;
  const key = t ? `${t.path}|${s.index}` : '';
  if (key !== lastKey) {
    lastKey = key;
    onTrackChanged(t);
  }
});

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const set = (a: MediaSessionAction, h: MediaSessionActionHandler) => {
    try {
      ms.setActionHandler(a, h);
    } catch {
      /* not supported */
    }
  };
  set('play', () => audio.play().catch(() => {}));
  set('pause', () => audio.pause());
  set('previoustrack', () => usePlayer.getState().prev());
  set('nexttrack', () => usePlayer.getState().next());
  set('seekto', (d) => d.seekTime != null && usePlayer.getState().seek(d.seekTime));
  set('seekbackward', () => usePlayer.getState().seek(audio.currentTime - 10));
  set('seekforward', () => usePlayer.getState().seek(audio.currentTime + 10));
}

// ───────────── инициализация и трей ─────────────

export function getAudio() {
  return audio;
}

export async function initPlayer() {
  const s = useApp.getState().settings;
  audio.volume = s.volume;
  usePlayer.setState({ volume: s.volume, shuffle: s.shuffle, repeat: s.repeat });

  await listen<string>('tray-action', (e) => {
    const p = usePlayer.getState();
    if (e.payload === 'playpause') p.toggle();
    else if (e.payload === 'next') p.next();
    else if (e.payload === 'prev') p.prev();
  });

  // при выходе фиксируем незавершённую сессию как скип
  window.addEventListener('beforeunload', () => endSession());
}
