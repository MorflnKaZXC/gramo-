import { useVirtualizer } from '@tanstack/react-virtual';
import { ReactNode, useRef } from 'react';

interface Props<T> {
  items: T[];
  rowHeight: number;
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
    estimateSize: () => rowHeight,
    overscan,
  });
  return (
    <div ref={ref} className={`vlist ${className}`}>
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((vi) => (
          <div
            key={vi.key}
            className="vrow"
            style={{ height: vi.size, transform: `translateY(${vi.start}px)` }}
          >
            {render(items[vi.index], vi.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
