import { useVirtualizer } from '@tanstack/react-virtual';
import { ReactNode, useEffect, useRef } from 'react';

interface Props<T> {
  items: T[];
  /** фиксированная высота строки или функция (для смешанных списков: заголовки + строки) */
  rowHeight: number | ((item: T, index: number) => number);
  render: (item: T, index: number) => ReactNode;
  className?: string;
  overscan?: number;
}

/** Виртуализированный список: в DOM только видимые строки. */
export function VList<T>({ items, rowHeight, render, className = '', overscan = 8 }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => ref.current,
    estimateSize: (i) => (typeof rowHeight === 'function' ? rowHeight(items[i], i) : rowHeight),
    overscan,
  });
  useEffect(() => {
    v.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  return (
    <div ref={ref} className={`vlist ${className}`}>
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((vi) => (
          <div key={vi.key} className="vrow" style={{ height: vi.size, transform: `translateY(${vi.start}px)` }}>
            {render(items[vi.index], vi.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
