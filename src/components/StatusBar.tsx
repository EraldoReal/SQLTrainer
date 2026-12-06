import React from 'react';
import { ExternalLink, Keyboard } from 'lucide-react';
import { Language, localizeText } from '../i18n/translations';

interface StatusBarProps {
  language: Language;
  left: React.ReactNode;
  right?: React.ReactNode;
  onOpenShortcuts: () => void;
  onOpenWebsite?: () => void;
}

export const statusButton =
  'inline-flex items-center gap-1 h-full px-1.5 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50';

export const StatusBar: React.FC<StatusBarProps> = ({
  language,
  left,
  right,
  onOpenShortcuts,
  onOpenWebsite,
}) => (
  <footer className="flex items-center justify-between gap-3 h-6 px-2 shrink-0 overflow-hidden whitespace-nowrap border-t border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 text-[11px] text-slate-600 dark:text-slate-400 select-none">
    <div className="flex items-center gap-3 min-w-0 h-full overflow-hidden">{left}</div>
    <div className="flex items-center gap-2 h-full shrink-0">
      {right}
      {onOpenWebsite && (
        <button type="button" onClick={onOpenWebsite} className={statusButton}>
          {localizeText(language, 'Website', 'Website')}
          <ExternalLink className="w-3 h-3" />
        </button>
      )}
      <button type="button" onClick={onOpenShortcuts} className={statusButton}>
        <Keyboard className="w-3 h-3" />
        <span className="hidden sm:inline">
          {localizeText(language, 'Tastenkürzel', 'Shortcuts')}
        </span>
      </button>
    </div>
  </footer>
);
