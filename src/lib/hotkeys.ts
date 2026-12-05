import { register, unregisterAll } from '@tauri-apps/plugin-global-shortcut';
import { create } from 'zustand';
import { toggleFavoriteCurrent } from './actions';
import type { Key } from './i18n';
import { getAudio, usePlayer } from './player';
import { useApp } from './store';
import type { HotkeyBind, Settings } from './types';

export interface HotkeyAction {
  id: string;
  label: Key;
  def: string; // комбинация по умолчанию ("" = не назначена)
  repeat?: boolean; // разрешить автоповтор при удержании
}

export const ACTIONS: HotkeyAction[] = [
  { id: 'playPause', label: 'hk_play', def: 'Space' },
  { id: 'next', label: 'hk_next', def: 'Ctrl+ArrowRight' },
  { id: 'prev', label: 'hk_prev', def: 'Ctrl+ArrowLeft' },
  { id: 'seekFwd', label: 'hk_seek_fwd', def: 'ArrowRight', repeat: true },
  { id: 'seekBack', label: 'hk_seek_back', def: 'ArrowLeft', repeat: true },
  { id: 'volUp', label: 'hk_vol_up', def: 'Ctrl+ArrowUp', repeat: true },
  { id: 'volDown', label: 'hk_vol_down', def: 'Ctrl+ArrowDown', repeat: true },
  { id: 'mute', label: 'hk_mute', def: 'KeyM' },
  { id: 'shuffle', label: 'hk_shuffle', def: 'KeyS' },
  { id: 'repeat', label: 'hk_repeat', def: 'KeyR' },
  { id: 'favoriteCurrent', label: 'hk_fav_current', def: 'KeyL' },
  { id: 'search', label: 'hk_search', def: 'Ctrl+KeyF' },
];

export function getBinds(s: Settings): Record<string, HotkeyBind> {
  const out: Record<string, HotkeyBind> = {};
  for (const a of ACTIONS) {
    const o = s.hotkeys?.[a.id] ?? {};
    out[a.id] = {
      combo: o.combo !== undefined ? o.combo : a.def,
      global: o.global ?? false,
      enabled: o.enabled ?? true,
    };
  }
  return out;
}

// ───────────── формат комбинаций ─────────────

const MODIFIER_CODES = new Set([
  'ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight',
]);

/** Любая комбинация: Ctrl/Alt/Shift/Win + клавиша (например Alt+CapsLock). Только модификатор — не комбинация. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (!e.code || MODIFIER_CODES.has(e.code) || e.code === 'Unidentified') return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  parts.push(e.code);
  return parts.join('+');
}

const PRETTY: Record<string, string> = {
  ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', Meta: 'Win',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
};

export function formatCombo(combo: string): string {
  if (!combo) return '—';
  return combo
    .split('+')
    .map((p) => PRETTY[p] ?? p.replace(/^Key/, '').replace(/^Digit/, ''))
    .join(' + ');
}

/** Формат для плагина глобальных хоткеев (Win = Super). */
export function toAccelerator(combo: string): string {
  return combo
    .split('+')
    .map((p) => (p === 'Meta' ? 'Super' : p))
    .join('+');
}

/** Какое действие уже использует эту комбинацию (только включённые). */
export function findConflict(combo: string, exceptId: string, binds: Record<string, HotkeyBind>): HotkeyAction | null {
  for (const a of ACTIONS) {
    if (a.id === exceptId) continue;
    const b = binds[a.id];
    if (b.enabled && b.combo && b.combo === combo) return a;
  }
  return null;
}

// ───────────── состояние (ошибки регистрации, режим записи) ─────────────

interface HkState {
  errors: Record<string, string>;
  capturing: boolean;
}
export const useHotkeyState = create<HkState>(() => ({ errors: {}, capturing: false }));

export function setCapturing(v: boolean) {
  useHotkeyState.setState({ capturing: v });
}
export const isCapturing = () => useHotkeyState.getState().capturing;

// ───────────── выполнение действий ─────────────

export function runAction(id: string) {
  const p = usePlayer.getState();
  const audio = getAudio();
  switch (id) {
    case 'playPause':
      p.toggle();
      break;
    case 'next':
      p.next();
      break;
    case 'prev':
      p.prev();
      break;
    case 'seekFwd':
      p.seek(audio.currentTime + 5);
      break;
    case 'seekBack':
      p.seek(audio.currentTime - 5);
      break;
    case 'volUp':
      p.setVolume(p.volume + 0.05);
      break;
    case 'volDown':
      p.setVolume(p.volume - 0.05);
      break;
    case 'mute':
      p.toggleMute();
      break;
    case 'shuffle':
      p.toggleShuffle();
      break;
    case 'repeat':
      p.cycleRepeat();
      break;
    case 'favoriteCurrent':
      toggleFavoriteCurrent();
      break;
    case 'search':
      useApp.getState().setSettingsOpen(false);
      useApp.getState().setPage('search');
      window.setTimeout(() => document.getElementById('search-input')?.focus(), 60);
      break;
  }
}

// ───────────── локальные хоткеи (окно в фокусе) ─────────────

function onKeyDown(e: KeyboardEvent) {
  if (isCapturing()) return;
  const app = useApp.getState();
  if (e.key === 'Escape') {
    if (app.settingsOpen) app.setSettingsOpen(false);
    else if (app.nowOpen) app.setNowOpen(false);
    return;
  }
  const combo = comboFromEvent(e);
  if (!combo) return;
  const el = e.target as HTMLElement | null;
  const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  const hasMod = e.ctrlKey || e.altKey || e.metaKey;
  if (typing && !hasMod) return;

  const binds = getBinds(app.settings);
  for (const a of ACTIONS) {
    const b = binds[a.id];
    // глобальные хоткеи срабатывают через ОС (в том числе при фокусе) — здесь их не дублируем
    if (!b.enabled || b.global || b.combo !== combo) continue;
    if (e.repeat && !a.repeat) return;
    e.preventDefault();
    runAction(a.id);
    return;
  }
}

// ───────────── глобальные хоткеи (работают из трея) ─────────────

let applying: Promise<void> = Promise.resolve();

/** Перерегистрирует глобальные хоткеи по текущим настройкам. Вызывается при любом изменении, без перезапуска. */
export function applyGlobalHotkeys(): Promise<void> {
  applying = applying.then(async () => {
    const binds = getBinds(useApp.getState().settings);
    try {
      await unregisterAll();
    } catch {
      /* ignore */
    }
    const errors: Record<string, string> = {};
    for (const a of ACTIONS) {
      const b = binds[a.id];
      if (!b.enabled || !b.global || !b.combo) continue;
      try {
        await register(toAccelerator(b.combo), (ev) => {
          if (ev.state === 'Pressed') runAction(a.id);
        });
      } catch (err) {
        errors[a.id] = String(err);
      }
    }
    useHotkeyState.setState({ errors });
  });
  return applying;
}

export function initHotkeys() {
  window.addEventListener('keydown', onKeyDown);
  applyGlobalHotkeys();
  let prev = useApp.getState().settings.hotkeys;
  useApp.subscribe((s) => {
    if (s.settings.hotkeys !== prev) {
      prev = s.settings.hotkeys;
      applyGlobalHotkeys();
    }
  });
}
