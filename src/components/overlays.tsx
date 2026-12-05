import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useT } from '../lib/i18n';
import { useApp } from '../lib/store';

// ───────────── контекстное меню ─────────────

export interface MenuItem {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  separator?: boolean;
}

interface MenuState {
  open: boolean;
  x: number;
  y: number;
  items: MenuItem[];
  show: (x: number, y: number, items: MenuItem[]) => void;
  hide: () => void;
}

export const useMenu = create<MenuState>((set) => ({
  open: false,
  x: 0,
  y: 0,
  items: [],
  show: (x, y, items) => set({ open: true, x, y, items }),
  hide: () => set({ open: false }),
}));

export function ContextMenu() {
  const { open, x, y, items, hide } = useMenu();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [open, x, y, items]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      hide();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', hide);
    };
  }, [open, hide]);

  if (!open) return null;
  return (
    <div ref={ref} className="menu" style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it.separator ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className="menu-item"
            disabled={it.disabled}
            onClick={() => {
              hide();
              it.onClick?.();
            }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}

// ───────────── модальный ввод текста ─────────────

interface PromptState {
  open: boolean;
  title: string;
  value: string;
  resolve: ((v: string | null) => void) | null;
  ask: (title: string, initial?: string) => Promise<string | null>;
  close: (v: string | null) => void;
}

export const usePrompt = create<PromptState>((set, get) => ({
  open: false,
  title: '',
  value: '',
  resolve: null,
  ask: (title, initial = '') =>
    new Promise((resolve) => set({ open: true, title, value: initial, resolve })),
  close: (v) => {
    get().resolve?.(v);
    set({ open: false, resolve: null });
  },
}));

export function PromptModal() {
  const { open, title, value, close } = usePrompt();
  const [text, setText] = useState(value);
  const t = useT();
  useEffect(() => setText(value), [value, open]);
  if (!open) return null;
  const submit = () => close(text.trim() ? text.trim() : null);
  return (
    <div className="modal-back" onMouseDown={() => close(null)}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <input
          autoFocus
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') close(null);
          }}
        />
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => close(null)}>
            {t('cancel')}
          </button>
          <button className="btn" onClick={submit}>
            {t('ok')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ───────────── тост ─────────────

export function Toast() {
  const toast = useApp((s) => s.toast);
  if (!toast) return null;
  return (
    <div key={toast.id} className="toast" role="status">
      {toast.text}
    </div>
  );
}

// ───────────── подтверждение ─────────────

interface ConfirmState {
  open: boolean;
  title: string;
  text: string;
  resolve: ((v: boolean) => void) | null;
  ask: (title: string, text?: string) => Promise<boolean>;
  close: (v: boolean) => void;
}

export const useConfirm = create<ConfirmState>((set, get) => ({
  open: false,
  title: '',
  text: '',
  resolve: null,
  ask: (title, text = '') => new Promise((resolve) => set({ open: true, title, text, resolve })),
  close: (v) => {
    get().resolve?.(v);
    set({ open: false, resolve: null });
  },
}));

export function ConfirmModal() {
  const { open, title, text, close } = useConfirm();
  const t = useT();
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false);
      if (e.key === 'Enter') close(true);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, close]);
  if (!open) return null;
  return (
    <div className="modal-back" onMouseDown={() => close(false)}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {text && <p className="muted">{text}</p>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={() => close(false)}>
            {t('cancel')}
          </button>
          <button className="btn" autoFocus onClick={() => close(true)}>
            {t('ok')}
          </button>
        </div>
      </div>
    </div>
  );
}
