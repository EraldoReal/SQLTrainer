import React, { useRef } from 'react';

interface ResizeHandleProps {
  /** `vertical` separates columns, `horizontal` separates rows. */
  orientation: 'vertical' | 'horizontal';
  label: string;
  /** Pointer movement in pixels since the previous call. */
  onResize: (delta: number) => void;
  className?: string;
}

const KEY_STEP = 24;

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  orientation,
  label,
  onResize,
  className = '',
}) => {
  const last = useRef<number | null>(null);
  const isColumn = orientation === 'vertical';

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      title={label}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = isColumn ? e.clientX : e.clientY;
      }}
      onPointerMove={(e) => {
        if (last.current === null) return;
        const position = isColumn ? e.clientX : e.clientY;
        onResize(position - last.current);
        last.current = position;
      }}
      onPointerUp={() => (last.current = null)}
      onPointerCancel={() => (last.current = null)}
      onKeyDown={(e) => {
        const back = isColumn ? 'ArrowLeft' : 'ArrowUp';
        const forward = isColumn ? 'ArrowRight' : 'ArrowDown';
        if (e.key !== back && e.key !== forward) return;
        e.preventDefault();
        onResize(e.key === back ? -KEY_STEP : KEY_STEP);
      }}
      className={`relative z-20 shrink-0 touch-none bg-slate-200 dark:bg-slate-800 hover:bg-blue-500 focus-visible:bg-blue-500 focus:outline-none transition-colors after:absolute ${
        isColumn
          ? 'w-px cursor-col-resize after:inset-y-0 after:-inset-x-1'
          : 'h-px cursor-row-resize after:inset-x-0 after:-inset-y-1'
      } ${className}`}
    />
  );
};
