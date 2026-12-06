import React from 'react';
import { labelPosition, type Anchor, type Route } from './router';

const Marker: React.FC<{ at: Anchor; many: boolean }> = ({ at, many }) => {
  const { x, y, dir } = at;
  const d = many
    ? `M ${x + dir * 14} ${y} L ${x} ${y - 8} M ${x + dir * 14} ${y} L ${x} ${y + 8} M ${x + dir * 19} ${y - 8} V ${y + 8}`
    : `M ${x + dir * 9} ${y - 8} V ${y + 8} M ${x + dir * 15} ${y - 8} V ${y + 8}`;
  return <path d={d} fill="none" stroke="currentColor" strokeWidth={1.8} />;
};

interface ErdConnectorProps {
  route: Route;
  fromMany: boolean;
  toMany: boolean;
  selected: boolean;
  dashed?: boolean;
  label?: string;
  title: string;
  onSelect: () => void;
}

export const ErdConnector: React.FC<ErdConnectorProps> = ({
  route,
  fromMany,
  toMany,
  selected,
  dashed,
  label,
  title,
  onSelect,
}) => {
  const { from, to, points } = route;
  const d = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const [labelX, labelY] = labelPosition(points);
  const text = (anchor: Anchor, many: boolean) => (
    <text
      x={anchor.x + anchor.dir * 25}
      y={anchor.y - 8}
      textAnchor="middle"
      className="fill-current text-[11px] font-mono font-bold"
    >
      {many ? 'n' : '1'}
    </text>
  );
  return (
    <g className={selected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={selected ? 3 : 1.8} strokeDasharray={dashed ? '6 4' : undefined} />
      <Marker at={from} many={fromMany} />
      <Marker at={to} many={toMany} />
      {text(from, fromMany)}
      {text(to, toMany)}
      {label && (
        <text x={labelX} y={labelY - 6} textAnchor="middle" className="fill-slate-700 dark:fill-slate-200 text-[11px] font-medium">
          {label}
        </text>
      )}
      {/* Wide invisible stroke so thin lines are easy to click */}
      <path
        d={d}
        fill="none"
        stroke="transparent"
        strokeWidth={14}
        className="cursor-pointer"
        style={{ pointerEvents: 'stroke' }}
        role="button"
        aria-label={title}
        onClick={onSelect}
      >
        <title>{title}</title>
      </path>
    </g>
  );
};
