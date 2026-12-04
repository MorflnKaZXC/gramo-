import { PointerEvent as RPE, useRef, useState } from 'react';

interface Props {
  value: number;
  max?: number;
  /** вызывается во время перетаскивания (например, громкость) */
  onChange?: (v: number) => void;
  /** вызывается при отпускании / клике (например, перемотка) */
  onCommit?: (v: number) => void;
  className?: string;
  label?: string;
}

export function Slider({ value, max = 1, onChange, onCommit, className = '', label }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);

  const calc = (e: RPE) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(max, Math.max(0, ((e.clientX - r.left) / r.width) * max));
  };
  const down = (e: RPE<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const v = calc(e);
    setDrag(v);
    onChange?.(v);
  };
  const move = (e: RPE<HTMLDivElement>) => {
    if (drag === null) return;
    const v = calc(e);
    setDrag(v);
    onChange?.(v);
  };
  const up = (e: RPE<HTMLDivElement>) => {
    if (drag === null) return;
    const v = calc(e);
    setDrag(null);
    onCommit?.(v);
    if (!onCommit) onChange?.(v);
  };

  const shown = drag ?? value;
  const pct = max > 0 ? Math.min(1, shown / max) : 0;
  return (
    <div
      ref={ref}
      className={`slider ${drag !== null ? 'dragging' : ''} ${className}`}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={shown}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setDrag(null)}
    >
      <div className="slider-track">
        <div className="slider-fill" style={{ transform: `scaleX(${pct})` }} />
      </div>
      <div className="slider-knob" style={{ left: `${pct * 100}%` }} />
    </div>
  );
}
