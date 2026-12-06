import React from 'react';
import { MousePointer2, Table2 } from 'lucide-react';
import type { ErdCardinality } from '@/engine/erdToSql';

export type ErdTool = 'select' | 'table' | ErdCardinality;

const RELATION_TOOLS: ErdCardinality[] = ['1:1', '1:N', 'N:M'];

/** Small crow's foot symbol as used on the connectors. */
const RelationIcon: React.FC<{ cardinality: ErdCardinality }> = ({ cardinality }) => {
  const leftMany = cardinality !== '1:1';
  const rightMany = cardinality === 'N:M';
  return (
    <svg width="26" height="14" viewBox="0 0 26 14" stroke="currentColor" strokeWidth="1.5" fill="none">
      <path d="M1 7H25" />
      {leftMany ? <path d="M8 7L1 2M8 7L1 12" /> : <path d="M4 2V12M8 2V12" />}
      {rightMany ? <path d="M18 7L25 2M18 7L25 12" /> : <path d="M18 2V12M22 2V12" />}
    </svg>
  );
};

interface ErdToolPaletteProps {
  isDe: boolean;
  tool: ErdTool;
  onSelect: (tool: ErdTool) => void;
}

export const ErdToolPalette: React.FC<ErdToolPaletteProps> = ({ isDe, tool, onSelect }) => {
  const button = (value: ErdTool, title: string, content: React.ReactNode) => (
    <button
      key={value}
      type="button"
      onClick={() => onSelect(value)}
      title={title}
      aria-label={title}
      aria-pressed={tool === value}
      className={`flex flex-col items-center justify-center gap-0.5 w-11 h-11 rounded-md border transition-colors cursor-pointer ${
        tool === value
          ? 'border-blue-600 bg-blue-600 text-white'
          : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
      }`}
    >
      {content}
    </button>
  );

  return (
    <div className="flex lg:flex-col items-center gap-1 p-1.5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
      {button('select', isDe ? 'Auswählen und verschieben (Esc)' : 'Select and move (Esc)', <MousePointer2 className="w-4 h-4" />)}
      {button('table', isDe ? 'Neue Tabelle platzieren' : 'Place new table', <Table2 className="w-4 h-4" />)}
      <span className="w-px h-6 lg:w-8 lg:h-px bg-slate-200 dark:bg-slate-700 mx-1 lg:my-1" />
      {RELATION_TOOLS.map((cardinality) => {
        const label = cardinality.replace('N:M', 'n:m').replace('N', 'n');
        return button(
          cardinality,
          isDe ? `${label}-Beziehung zeichnen` : `Draw ${label} relationship`,
          <>
            <RelationIcon cardinality={cardinality} />
            <span className="text-[9px] font-mono font-bold leading-none">{label}</span>
          </>
        );
      })}
    </div>
  );
};
