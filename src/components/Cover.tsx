import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { Track } from '../lib/types';
import { Music } from './icons';

// Цепочка источников обложки: теги файла → обложка провайдера → MusicBrainz/CAA, iTunes, Deezer (в Rust, с проверкой
// совпадения исполнителя и названия). Всё в фоне, результат кэшируется на диск.

const localCache = new Map<number, string | null>();
const localInflight = new Map<number, Promise<string | null>>();
const extCache = new Map<string, string | null>();
const extInflight = new Map<string, Promise<string | null>>();

export function resetCoverCache() {
  localCache.clear();
  extCache.clear();
}

function localCover(id: number): Promise<string | null> {
  if (localCache.has(id)) return Promise.resolve(localCache.get(id)!);
  let p = localInflight.get(id);
  if (!p) {
    p = api
      .getCover(id)
      .then((path) => {
        const url = path ? convertFileSrc(path) : null;
        localCache.set(id, url);
        return url;
      })
      .catch(() => null)
      .finally(() => localInflight.delete(id));
    localInflight.set(id, p);
  }
  return p;
}

// не больше 2 одновременных внешних поисков, чтобы не нагружать сеть и API
let active = 0;
const waiters: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>((r) => waiters.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiters.shift()?.();
  }
}

function externalCover(t: Track): Promise<string | null> {
  if (!t.artist || !t.title) return Promise.resolve(null);
  const key = `${t.artist}|${t.title}`.toLowerCase();
  if (extCache.has(key)) return Promise.resolve(extCache.get(key)!);
  let p = extInflight.get(key);
  if (!p) {
    p = slot(() => api.lookupCover(t.artist, t.title, t.album))
      .then((path) => {
        const url = path ? convertFileSrc(path) : null;
        extCache.set(key, url);
        return url;
      })
      .catch(() => null)
      .finally(() => extInflight.delete(key));
    extInflight.set(key, p);
  }
  return p;
}

interface Props {
  track: Track | null;
  className?: string;
  eager?: boolean;
}

/** Обложка: ленивая загрузка, чёрно-белая заглушка с «мерцанием» пока идёт поиск, плавное появление. */
export function Cover({ track, className = '', eager }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(!!eager);
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const triedExternal = useRef(false);

  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver(
      (en) => {
        if (en.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);

  const key = track ? `${track.source}|${track.id}|${track.path}|${track.coverUrl ?? ''}` : '';

  useEffect(() => {
    triedExternal.current = false;
    if (!track || !seen) {
      setSrc(null);
      setLoading(false);
      return;
    }
    let alive = true;
    (async () => {
      setLoading(true);
      // 1) теги файла
      if (track.source === 'local' && track.id > 0) {
        const u = await localCover(track.id);
        if (!alive) return;
        if (u) {
          setSrc(u);
          setLoading(false);
          return;
        }
      }
      // 2) обложка от провайдера
      if (track.coverUrl) {
        setSrc(track.coverUrl);
        setLoading(false);
        return;
      }
      // 3) открытые базы
      triedExternal.current = true;
      const u = await externalCover(track);
      if (!alive) return;
      setSrc(u);
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, seen]);

  // обложка провайдера не загрузилась — переходим к открытым базам
  const onError = async () => {
    setSrc(null);
    if (!track || triedExternal.current) return;
    triedExternal.current = true;
    setLoading(true);
    const u = await externalCover(track);
    setSrc(u);
    setLoading(false);
  };

  return (
    <div ref={ref} className={`cover ${loading && !src ? 'loading' : ''} ${className}`}>
      {src ? <img key={src} src={src} alt="" decoding="async" draggable={false} onError={onError} /> : <Music className="cover-ph" />}
    </div>
  );
}
