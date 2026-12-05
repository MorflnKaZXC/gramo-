import { convertFileSrc } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { ReactNode, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { useApp } from '../lib/store';
type Covered = { id: number; cover: string | null; coverFull: string | null };
export type CoverKind = 'playlist' | 'group';
import { Folder, List } from './icons';

const versions = new Map<string, number>();

/** Файл обложки плейлиста → URL с учётом версии (чтобы после замены не показывалась старая картинка). */
export function plCoverUrl(p: Covered, full = false, kind: CoverKind = 'playlist'): string | null {
  const path = full ? p.coverFull : p.cover;
  if (!path) return null;
  return `${convertFileSrc(path)}?v=${versions.get(kind + p.id) ?? 0}`;
}

export function bumpPlaylistCover(id: number, kind: CoverKind = 'playlist') {
  versions.set(kind + id, (versions.get(kind + id) ?? 0) + 1);
}

/** Аватарка плейлиста: миниатюра или нейтральная чёрно-белая заглушка. */
export function PlaylistAvatar({ p, className = '', full, kind = 'playlist', icon }: { p: Covered; className?: string; full?: boolean; kind?: CoverKind; icon?: ReactNode }) {
  const url = plCoverUrl(p, full, kind);
  return <div className={`pl-avatar ${className}`}>{url ? <img src={url} alt="" decoding="async" draggable={false} loading="lazy" /> : icon ?? (kind === 'group' ? <Folder /> : <List />)}</div>;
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

export function CoverEditor({ playlist, src, onClose, kind = 'playlist' }: { playlist: { id: number }; src: string; onClose: () => void; kind?: CoverKind }) {
  const t = useT();
  const [tmp, setTmp] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = useApp((s) => (kind === 'group' ? s.reloadGroups : s.reloadPlaylists));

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
      if (kind === 'group') await api.groupCoverSave(playlist.id, tmp);
      else await api.playlistCoverSave(playlist.id, tmp);
      bumpPlaylistCover(playlist.id, kind);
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
