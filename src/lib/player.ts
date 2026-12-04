import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { create } from 'zustand';
import { getProvider } from '../providers';
import { api } from './api';
import { shuffled } from './format';
import { tr } from './i18n';
import { useApp } from './store';
import type { Repeat, Track } from './types';

const audio = new Audio();
audio.preload = 'auto';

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
}

let loadToken = 0;
let errorStreak = 0;

async function resolveSrc(t: Track): Promise<string | null> {
  if (t.source === 'local') return convertFileSrc(t.path);
  if (t.streamUrl) return t.streamUrl;
  const p = getProvider(t.source);
  if (!p || !t.remoteId) return null;
  return p.getStreamUrl(t.remoteId);
}

async function load(t: Track) {
  const token = ++loadToken;
  usePlayer.setState({ loading: true, position: 0, duration: t.durationMs / 1000 });
  try {
    const src = await resolveSrc(t);
    if (token !== loadToken) return;
    if (!src) throw new Error('no_stream');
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
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    if (index < queue.length - 1) get().playIndex(index + 1);
    else if (repeat === 'all' || (!auto && queue.length > 1)) get().playIndex(0);
    else {
      audio.pause();
      audio.currentTime = 0;
      set({ position: 0 });
    }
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
      set({ shuffle: false, queue: base, original: null, index: cur ? Math.max(0, base.findIndex((t) => t.id === cur.id && t.path === cur.path)) : index });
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
  const key = t ? `${t.id}|${t.path}|${s.index}` : '';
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

// ───────────── инициализация, трей, горячие клавиши ─────────────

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

  window.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    const p = usePlayer.getState();
    const app = useApp.getState();
    const ctrl = e.ctrlKey || e.metaKey;
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        p.toggle();
        break;
      case 'ArrowRight':
        e.preventDefault();
        ctrl ? p.next() : p.seek(audio.currentTime + 5);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        ctrl ? p.prev() : p.seek(audio.currentTime - 5);
        break;
      case 'ArrowUp':
        if (ctrl) {
          e.preventDefault();
          p.setVolume(p.volume + 0.05);
        }
        break;
      case 'ArrowDown':
        if (ctrl) {
          e.preventDefault();
          p.setVolume(p.volume - 0.05);
        }
        break;
      case 'KeyM':
        p.toggleMute();
        break;
      case 'KeyS':
        if (!ctrl) p.toggleShuffle();
        break;
      case 'KeyR':
        if (!ctrl) p.cycleRepeat();
        break;
      case 'KeyL': {
        const t = p.current();
        if (t) app.toggleFav(t);
        break;
      }
      case 'KeyF':
        if (ctrl) {
          e.preventDefault();
          app.setPage('search');
          window.setTimeout(() => document.getElementById('search-input')?.focus(), 50);
        }
        break;
      case 'Escape':
        if (app.nowOpen) app.setNowOpen(false);
        break;
    }
  });
}
