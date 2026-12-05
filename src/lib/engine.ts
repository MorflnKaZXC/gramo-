// Единый «движок» воспроизведения с интерфейсом <audio>: обычный HTMLAudioElement (файлы, потоки)
// или встроенный плеер YouTube (IFrame Player API — официальный способ воспроизвести полный трек YouTube).
// Видео остаётся видимым в окошке «YouTube-dock» (требование правил встраивания), звук не извлекается.

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApi: Promise<any> | null = null;
function loadYtApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApi) return ytApi;
  ytApi = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      ytApi = null;
      reject(new Error('offline: youtube'));
    };
    document.head.appendChild(s);
  });
  return ytApi;
}

export const YT_PREFIX = 'youtube:';
const FORWARD = ['play', 'pause', 'playing', 'waiting', 'loadedmetadata', 'durationchange', 'timeupdate', 'ended', 'error'];

export class Engine extends EventTarget {
  private a = new Audio();
  private mode: 'audio' | 'yt' = 'audio';
  private yt: any = null;
  private ytReady: Promise<void> = Promise.resolve();
  private ytPaused = true;
  private ytTime = 0;
  private ytDur = NaN;
  private timer: number | undefined;
  private _src = '';
  private _vol = 0.8;
  private _muted = false;

  constructor() {
    super();
    this.a.preload = 'auto';
    for (const ev of FORWARD) {
      this.a.addEventListener(ev, () => {
        if (this.mode === 'audio') this.dispatchEvent(new Event(ev));
      });
    }
  }

  get src() {
    return this._src;
  }
  set src(v: string) {
    this._src = v;
    if (v.startsWith(YT_PREFIX)) {
      this.a.pause();
      this.mode = 'yt';
      this.ytTime = 0;
      this.ytDur = NaN;
      this.ytReady = this.ytLoad(v.slice(YT_PREFIX.length));
    } else {
      this.stopYt();
      this.mode = 'audio';
      this.a.src = v;
    }
  }

  get paused() {
    return this.mode === 'yt' ? this.ytPaused : this.a.paused;
  }
  get currentTime() {
    return this.mode === 'yt' ? this.ytTime : this.a.currentTime;
  }
  set currentTime(v: number) {
    if (this.mode === 'yt') {
      this.ytTime = v;
      try {
        this.yt?.seekTo(v, true);
      } catch {
        /* ignore */
      }
    } else this.a.currentTime = v;
  }
  get duration() {
    return this.mode === 'yt' ? this.ytDur : this.a.duration;
  }
  get volume() {
    return this._vol;
  }
  set volume(v: number) {
    this._vol = v;
    this.a.volume = v;
    try {
      this.yt?.setVolume(Math.round(v * 100));
    } catch {
      /* ignore */
    }
  }
  get muted() {
    return this._muted;
  }
  set muted(m: boolean) {
    this._muted = m;
    this.a.muted = m;
    try {
      if (m) this.yt?.mute();
      else this.yt?.unMute();
    } catch {
      /* ignore */
    }
  }
  get playbackRate() {
    return 1;
  }

  async play(): Promise<void> {
    if (this.mode === 'audio') return this.a.play();
    await this.ytReady;
    this.yt?.playVideo();
  }
  pause() {
    if (this.mode === 'audio') this.a.pause();
    else {
      try {
        this.yt?.pauseVideo();
      } catch {
        /* ignore */
      }
    }
  }

  // ───── YouTube ─────
  private emit(ev: string) {
    if (this.mode === 'yt') this.dispatchEvent(new Event(ev));
  }

  private stopYt() {
    window.clearInterval(this.timer);
    this.timer = undefined;
    this.ytPaused = true;
    try {
      this.yt?.stopVideo();
    } catch {
      /* ignore */
    }
    document.documentElement.dataset.yt = '';
  }

  private startPoll() {
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      if (this.mode !== 'yt' || !this.yt) return;
      try {
        this.ytTime = this.yt.getCurrentTime() || 0;
        const d = this.yt.getDuration();
        if (d && d !== this.ytDur) {
          this.ytDur = d;
          this.emit('durationchange');
        }
      } catch {
        return;
      }
      this.emit('timeupdate');
    }, 250);
  }

  private async ytLoad(id: string): Promise<void> {
    const YT = await loadYtApi();
    if (this.mode !== 'yt' || this._src !== YT_PREFIX + id) return;
    document.documentElement.dataset.yt = '1';
    if (this.yt) {
      this.yt.loadVideoById(id);
      return;
    }
    await new Promise<void>((resolve) => {
      this.yt = new YT.Player('yt-player', {
        width: '100%',
        height: '100%',
        videoId: id,
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3 },
        events: {
          onReady: () => {
            this.yt.setVolume(Math.round(this._vol * 100));
            if (this._muted) this.yt.mute();
            this.yt.playVideo();
            resolve();
          },
          onStateChange: (e: { data: number }) => this.onYtState(e.data),
          onError: () => {
            this.ytPaused = true;
            this.emit('error');
          },
        },
      });
    });
  }

  private onYtState(s: number) {
    if (this.mode !== 'yt') return;
    if (s === 1) {
      this.ytPaused = false;
      this.startPoll();
      this.emit('loadedmetadata');
      this.emit('play');
      this.emit('playing');
    } else if (s === 2) {
      this.ytPaused = true;
      this.emit('pause');
    } else if (s === 3) {
      this.emit('waiting');
    } else if (s === 0) {
      this.ytPaused = true;
      window.clearInterval(this.timer);
      this.emit('pause');
      this.emit('ended');
    }
  }
}
