import { convertFileSrc } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { useApp } from '../lib/store';
import type { Playlist } from '../lib/types';
import { List } from './icons';

const versions = new Map<number, number>();

/** Файл обложки плейлиста → URL с учётом версии (чтобы после замены не показывалась старая картинка). */
export function plCoverUrl(p: Playlist, full = false): string | null {
  const path = full ? p.coverFull : p.cover;
  if (!path) return null;
  return `${convertFileSrc(path)}?v=${versions.get(p.id) ?? 0}`;
}

export function bumpPlaylistCover(id: number) {
  versions.set(id, (versions.get(id) ?? 0) + 1);
}

/** Аватарка плейлиста: миниатюра или нейтральная чёрно-белая заглушка. */
export function PlaylistAvatar({ p, className = '', full }: { p: Playlist; className?: string; full?: boolean }) {
  const url = plCoverUrl(p, full);
  return <div className={`pl-avatar ${className}`}>{url ? <img src={url} alt="" decoding="async" draggable={false} loading="lazy" /> : <List />}</div>;
}

/** Выбор файла (png/jpg/webp), предпросмотр в квадрате и круге, сохранение/отмена. Возвращает управление через onClose. */
export async function pickCoverFile(): Promise<string | null> {
  const r = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  return typeof r === 'string' ? r : null;
}

export function CoverEditor({ playlist, src, onClose }: { playlist: Playlist; src: string; onClose: () => void }) {
  const t = useT();
  const [tmp, setTmp] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = useApp((s) => s.reloadPlaylists);

  useEffect(() => {
    let alive = true;
    api
      .playlistCoverPreview(src)
      .then((p) => alive && setTmp(p))
      .catch((e) => alive && setErr(String(e)));
    return () => {
      alive = false;
    };
  }, [src]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [onClose]);

  const save = async () => {
    if (!tmp) return;
    setBusy(true);
    try {
      await api.playlistCoverSave(playlist.id, tmp);
      bumpPlaylistCover(playlist.id);
      await reload();
      onClose();
    } catch (e) {
      setErr(String(e));
      setBusy(false);
    }
  };

  const url = tmp ? convertFileSrc(tmp) : null;
  return (
    <div className="modal-back" onMouseDown={onClose}>
      <div className="modal cover-editor" onMouseDown={(e) => e.stopPropagation()}>
        <h3>{t('pl_cover')}</h3>
        {err ? (
          <p className="muted">{t('pl_cover_err', { msg: err })}</p>
        ) : (
          <div className="ce-preview">
            <div className="ce-box square">{url ? <img src={url} alt="" /> : <span className="spinner" />}</div>
            <div className="ce-box circle">{url ? <img src={url} alt="" /> : <span className="spinner" />}</div>
          </div>
        )}
        <p className="muted small">{t('pl_cover_hint')}</p>
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            {t('cancel')}
          </button>
          <button className="btn" disabled={!tmp || busy} onClick={save}>
            {t('save')}
          </button>
        </div>
      </div>
    </div>
  );
}
