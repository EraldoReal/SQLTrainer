import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Language, localizeText } from '../i18n/translations';
import { formatShortcut } from '../utils/shortcuts';
import { kbd } from './ui/styles';

export interface Command {
  id: string;
  group: string;
  label: string;
  keywords?: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  language: Language;
  commands: Command[];
  onClose: () => void;
}

export function filterCommands(commands: Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((command) => {
    const haystack = `${command.group} ${command.label} ${command.keywords ?? ''}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ language, commands, onClose }) => {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  const matches = filterCommands(commands, query);
  const active = Math.min(index, matches.length - 1);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active, query]);

  const close = () => {
    onClose();
    previousFocus.current?.focus();
  };
  const run = (command: Command) => {
    close();
    command.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-slate-950/40"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={localizeText(language, 'Befehle', 'Commands')}
        className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2 px-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                close();
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (matches.length === 0) return;
                const step = e.key === 'ArrowDown' ? 1 : -1;
                setIndex((active + step + matches.length) % matches.length);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (matches[active]) run(matches[active]);
              } else if (e.key === 'Tab') {
                e.preventDefault();
              }
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-list"
            aria-activedescendant={matches[active] ? `command-${matches[active].id}` : undefined}
            placeholder={localizeText(
              language,
              'Befehl, Datenbank oder Ansicht suchen…',
              'Search commands, databases or views…'
            )}
            className="flex-1 h-11 bg-transparent text-sm text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <span className={kbd}>Esc</span>
        </div>

        <div ref={listRef} id="command-list" role="listbox" className="max-h-80 overflow-y-auto py-1">
          {matches.length === 0 && (
            <p className="px-3 py-4 text-xs text-center text-slate-500">
              {localizeText(language, 'Nichts gefunden.', 'No matches.')}
            </p>
          )}
          {matches.map((command, i) => (
            <React.Fragment key={command.id}>
              {command.group !== matches[i - 1]?.group && (
                <div className="px-3 pt-2 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                  {command.group}
                </div>
              )}
              <div
                id={`command-${command.id}`}
                role="option"
                aria-selected={i === active}
                onPointerMove={() => setIndex(i)}
                onClick={() => run(command)}
                className={`flex items-center justify-between gap-3 mx-1 px-2 py-1.5 rounded-md text-xs cursor-pointer ${
                  i === active ? 'bg-blue-600 text-white' : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                <span className="truncate">{command.label}</span>
                {command.shortcut && (
                  <span className="font-mono text-[10px] opacity-70 shrink-0">
                    {formatShortcut(command.shortcut)}
                  </span>
                )}
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
};
