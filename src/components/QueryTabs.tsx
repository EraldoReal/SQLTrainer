import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Language, localizeText } from '../i18n/translations';
import { isBlankSql, type QueryTab } from '../utils/queryTabs';

interface QueryTabsProps {
  language: Language;
  tabs: QueryTab[];
  activeId: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onClose: (id: string) => void;
  onRename: (id: string, title: string) => void;
}

export const QueryTabs: React.FC<QueryTabsProps> = ({
  language,
  tabs,
  activeId,
  onSelect,
  onAdd,
  onClose,
  onRename,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const commitRename = () => {
    if (renamingId && draft.trim()) onRename(renamingId, draft.trim());
    setRenamingId(null);
  };

  const requestClose = (tab: QueryTab) => {
    // Closing discards the query, so non-empty tabs need a second click
    if (isBlankSql(tab.sql) || confirmId === tab.id) {
      setConfirmId(null);
      onClose(tab.id);
    } else {
      setConfirmId(tab.id);
    }
  };

  return (
    <div
      role="tablist"
      className="flex items-stretch gap-0.5 px-2 pt-1 overflow-x-auto bg-slate-100/90 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 shrink-0"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        return (
          <div
            key={tab.id}
            onMouseLeave={() => setConfirmId((id) => (id === tab.id ? null : id))}
            className={`flex items-center gap-1 pl-2.5 pr-1 rounded-t-md border border-b-0 text-xs shrink-0 ${
              isActive
                ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-semibold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            {renamingId === tab.id ? (
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') setRenamingId(null);
                }}
                aria-label={localizeText(language, 'Tab-Name', 'Tab name')}
                className="w-28 my-0.5 px-1 text-xs rounded border border-blue-400 bg-white dark:bg-slate-950 focus:outline-none"
              />
            ) : (
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelect(tab.id)}
                onDoubleClick={() => {
                  setDraft(tab.title);
                  setRenamingId(tab.id);
                }}
                title={localizeText(language, 'Doppelklick zum Umbenennen', 'Double-click to rename')}
                className="py-1 max-w-[180px] truncate cursor-pointer"
              >
                {tab.title}
              </button>
            )}
            <button
              type="button"
              onClick={() => requestClose(tab)}
              aria-label={localizeText(language, `${tab.title} schließen`, `Close ${tab.title}`)}
              className={`p-0.5 rounded cursor-pointer ${
                confirmId === tab.id
                  ? 'bg-rose-600 text-white px-1.5 text-[10px] font-semibold'
                  : 'hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {confirmId === tab.id ? (
                localizeText(language, 'Löschen?', 'Discard?')
              ) : (
                <X className="w-3 h-3" />
              )}
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onAdd}
        title={localizeText(language, 'Neue Abfrage', 'New query')}
        className="inline-flex items-center gap-1 px-2 py-1 mb-0.5 rounded text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>{localizeText(language, 'Neue Abfrage', 'New query')}</span>
      </button>
    </div>
  );
};
