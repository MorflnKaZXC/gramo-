import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { Track } from '../lib/types';
import { Music } from './icons';

const cache = new Map<number, string | null>();
const inflight = new Map<number, Promise<string | null>>();

export function resetCoverCache() {
  cache.clear();
}

function localCover(id: number): Promise<string | null> {
  if (cache.has(id)) return Promise.resolve(cache.get(id)!);
  let p = inflight.get(id);
  if (!p) {
    p = api
      .getCover(id)
      .then((path) => {
        const url = path ? convertFileSrc(path) : null;
        cache.set(id, url);
        return url;
      })
      .catch(() => null)
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
  }
  return p;
}

interface Props {
  track: Track | null;
  className?: string;
  eager?: boolean;
}

/** Обложка с ленивой загрузкой (IntersectionObserver) и плавным появлением при смене. */
export function Cover({ track, className = '', eager }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(!!eager);
  const [src, setSrc] = useState<string | null>(null);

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

  useEffect(() => {
    if (!track || !seen) {
      setSrc(null);
      return;
    }
    let alive = true;
    if (track.source === 'local' && track.id > 0) {
      const cached = cache.get(track.id);
      if (cached !== undefined) setSrc(cached ?? track.coverUrl);
      else localCover(track.id).then((u) => alive && setSrc(u ?? track.coverUrl));
    } else {
      setSrc(track.coverUrl);
    }
    return () => {
      alive = false;
    };
  }, [track?.id, track?.path, track?.coverUrl, seen]);

  return (
    <div ref={ref} className={`cover ${className}`}>
      {src ? <img key={src} src={src} alt="" decoding="async" draggable={false} onError={() => setSrc(null)} /> : <Music className="cover-ph" />}
    </div>
  );
}
