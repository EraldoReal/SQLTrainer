import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { Language, localizeText } from '../i18n/translations';
import { formatShortcut } from '../utils/shortcuts';
import { buttonGhost, kbd } from './ui/styles';

const SECTIONS: { de: string; en: string; items: [string, string, string][] }[] = [
  {
    de: 'Überall',
    en: 'Everywhere',
    items: [
      ['mod+K', 'Befehle und Datenbanken suchen', 'Search commands and databases'],
      ['mod+O', 'Datei öffnen', 'Open file'],
      ['?', 'Diese Übersicht', 'This overview'],
      ['Esc', 'Dialog oder Menü schließen', 'Close dialog or menu'],
    ],
  },
  {
    de: 'SQL-Editor',
    en: 'SQL editor',
    items: [
      ['mod+enter', 'Ausführen (nur die Auswahl, falls markiert)', 'Run (only the selection, if any)'],
      ['mod+S', 'Abfrage als Datei speichern', 'Save query to file'],
      ['alt+N', 'Neuer Abfrage-Tab', 'New query tab'],
      ['alt+1 … 9', 'Zu Tab wechseln', 'Switch to tab'],
      ['mod+B', 'Schema ein-/ausblenden', 'Toggle schema'],
      ['mod+J', 'Ergebnis ein-/ausblenden', 'Toggle results'],
    ],
  },
  {
    de: 'Hub',
    en: 'Hub',
    items: [
      ['/', 'Liste durchsuchen', 'Search the list'],
      ['↑ ↓', 'Eintrag wählen', 'Select entry'],
      ['enter', 'Öffnen', 'Open'],
      ['F2', 'Umbenennen', 'Rename'],
      ['Entf / ⌫', 'Löschen (mit Rückfrage)', 'Delete (asks first)'],
    ],
  },
];

export const ShortcutHelp: React.FC<{ language: Language; onClose: () => void }> = ({
  language,
  onClose,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={localizeText(language, 'Tastenkürzel', 'Keyboard shortcuts')}
        className="w-full max-w-md max-h-full overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold">
            {localizeText(language, 'Tastenkürzel', 'Keyboard shortcuts')}
          </h2>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label={localizeText(language, 'Schließen', 'Close')}
            className={buttonGhost}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-4">
          {SECTIONS.map((section) => (
            <section key={section.en}>
              <h3 className="mb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                {localizeText(language, section.de, section.en)}
              </h3>
              <dl className="divide-y divide-slate-100 dark:divide-slate-800">
                {section.items.map(([keys, de, en]) => (
                  <div key={keys} className="flex items-center justify-between gap-3 py-1.5 text-xs">
                    <dt className="text-slate-700 dark:text-slate-200">
                      {localizeText(language, de, en)}
                    </dt>
                    <dd className={kbd}>{formatShortcut(keys)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
