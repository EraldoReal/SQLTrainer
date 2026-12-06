import React, { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Download, Pencil, Trash2, X } from 'lucide-react';
import { Language, localizeText } from '../i18n/translations';
import { buttonDanger, buttonGhost, buttonPrimary, buttonSecondary, textInput } from './ui/styles';

export interface HubItem {
  id: string;
  name: string;
  updatedAt: number;
  updatedLabel: string;
  badge?: { label: string; classes: string };
  isActive?: boolean;
  /** Values of the numeric columns. */
  numbers: number[];
  summary: string;
  tables: string[];
  preview?: string;
  onOpen: () => void;
  onRename: (name: string) => void;
  onDuplicate?: () => void;
  onExport?: () => void;
  onDelete: () => void;
}

interface HubListProps {
  language: Language;
  items: HubItem[];
  columns: string[];
  openLabel: string;
}

type SortKey = 'name' | 'updated' | number;

/** Sortable table with keyboard navigation and a detail pane for the selected entry. */
export const HubList: React.FC<HubListProps> = ({ language, items, columns, openLabel }) => {
  const text = (de: string, en: string) => localizeText(language, de, en);
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({
    key: 'updated',
    ascending: false,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement | null>(null);

  const sorted = [...items].sort((a, b) => {
    const result =
      sort.key === 'name'
        ? a.name.localeCompare(b.name, undefined, { numeric: true })
        : sort.key === 'updated'
          ? a.updatedAt - b.updatedAt
          : a.numbers[sort.key] - b.numbers[sort.key];
    return sort.ascending ? result : -result;
  });
  const selected = sorted.find((item) => item.id === selectedId) ?? sorted[0];

  const focusRow = (id: string) => {
    setSelectedId(id);
    bodyRef.current?.querySelector<HTMLElement>(`[data-hub-row="${CSS.escape(id)}"]`)?.focus();
  };

  const finishRename = (item: HubItem) => {
    const name = renaming?.draft.trim();
    if (name && name !== item.name) item.onRename(name);
    setRenaming(null);
  };

  const startRename = (item: HubItem) => {
    setSelectedId(item.id);
    setDeletingId(null);
    setRenaming({ id: item.id, draft: item.name });
  };

  const startDelete = (item: HubItem) => {
    setSelectedId(item.id);
    setRenaming(null);
    setDeletingId(item.id);
  };

  const handleRowKey = (e: React.KeyboardEvent, item: HubItem, index: number) => {
    if (e.target !== e.currentTarget) return;
    const move = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: sorted.length - 1 }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      focusRow(sorted[Math.max(0, Math.min(sorted.length - 1, move))].id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      item.onOpen();
    } else if (e.key === 'F2') {
      e.preventDefault();
      startRename(item);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      startDelete(item);
    }
  };

  const header = (key: SortKey, label: string, className = '') => (
    <th
      aria-sort={sort.key === key ? (sort.ascending ? 'ascending' : 'descending') : 'none'}
      className={`sticky top-0 z-10 h-8 px-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap ${className}`}
    >
      <button
        type="button"
        onClick={() =>
          setSort((current) => ({
            key,
            ascending: current.key === key ? !current.ascending : key === 'name',
          }))
        }
        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
      >
        {label}
        {sort.key === key &&
          (sort.ascending ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
      </button>
    </th>
  );

  const rowActions = (item: HubItem) => [
    { label: text('Umbenennen', 'Rename'), icon: Pencil, run: () => startRename(item) },
    ...(item.onDuplicate ? [{ label: text('Duplizieren', 'Duplicate'), icon: Copy, run: item.onDuplicate }] : []),
    ...(item.onExport ? [{ label: text('Export (.db)', 'Export (.db)'), icon: Download, run: item.onExport }] : []),
    { label: text('Löschen', 'Delete'), icon: Trash2, run: () => startDelete(item) },
  ];

  return (
    <div className="flex-1 flex min-h-0">
      <div className="flex-1 min-w-0 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr>
              {header('name', text('Name', 'Name'))}
              {columns.map((label, i) => (
                <React.Fragment key={label}>{header(i, label, 'text-right hidden sm:table-cell')}</React.Fragment>
              ))}
              {header('updated', text('Geändert', 'Modified'), 'hidden xl:table-cell')}
              <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                <span className="sr-only">{text('Aktionen', 'Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {sorted.map((item, index) => {
              const isSelected = item.id === selected?.id;
              const cell = 'h-10 px-3 border-b border-slate-100 dark:border-slate-800';
              return (
                <tr
                  key={item.id}
                  data-hub-row={item.id}
                  tabIndex={isSelected ? 0 : -1}
                  aria-selected={isSelected}
                  onClick={() => setSelectedId(item.id)}
                  onDoubleClick={item.onOpen}
                  onKeyDown={(e) => handleRowKey(e, item, index)}
                  className={`focus:outline-none focus-visible:[&>td]:bg-blue-100 dark:focus-visible:[&>td]:bg-blue-900/50 cursor-default ${
                    isSelected ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className={`${cell} max-w-0 w-full`}>
                    {renaming?.id === item.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          finishRename(item);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1"
                      >
                        <input
                          autoFocus
                          value={renaming.draft}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setRenaming({ id: item.id, draft: e.target.value })}
                          onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                          aria-label={text('Neuer Name', 'New name')}
                          className={`${textInput} flex-1 min-w-0`}
                        />
                        <button type="submit" aria-label={text('Speichern', 'Save')} className={buttonPrimary}>
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenaming(null)}
                          aria-label={text('Abbrechen', 'Cancel')}
                          className={buttonGhost}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold truncate">{item.name}</span>
                        {item.badge && (
                          <span className={`shrink-0 px-1.5 rounded border text-[10px] font-medium ${item.badge.classes}`}>
                            {item.badge.label}
                          </span>
                        )}
                        {item.isActive && (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            {text('Aktiv', 'Active')}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  {item.numbers.map((value, i) => (
                    <td key={i} className={`${cell} text-right font-mono tabular-nums hidden sm:table-cell`}>
                      {value.toLocaleString(language === 'de' ? 'de-DE' : 'en-US')}
                    </td>
                  ))}
                  <td className={`${cell} font-mono text-[11px] text-slate-500 whitespace-nowrap hidden xl:table-cell`}>
                    {item.updatedLabel}
                  </td>
                  <td
                    className={`${cell} whitespace-nowrap`}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    {deletingId === item.id ? (
                      <div
                        className="flex items-center justify-end gap-1"
                        onKeyDown={(e) => e.key === 'Escape' && setDeletingId(null)}
                      >
                        <button
                          type="button"
                          autoFocus
                          onClick={() => {
                            setDeletingId(null);
                            item.onDelete();
                          }}
                          className={buttonDanger}
                        >
                          {text('Wirklich löschen', 'Really delete')}
                        </button>
                        <button type="button" onClick={() => setDeletingId(null)} className={buttonSecondary}>
                          {text('Abbrechen', 'Cancel')}
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-0.5">
                        {rowActions(item).map(({ label, icon: Icon, run }) => (
                          <button
                            key={label}
                            type="button"
                            onClick={run}
                            title={label}
                            aria-label={`${label}: ${item.name}`}
                            className={buttonGhost}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </button>
                        ))}
                        <button type="button" onClick={item.onOpen} title={openLabel} className={`${buttonSecondary} ml-1`}>
                          {text('Öffnen', 'Open')}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selected && (
        <aside
          aria-label={text('Details', 'Details')}
          className="hidden lg:flex flex-col w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
        >
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <h2 className="text-sm font-semibold break-words">{selected.name}</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {selected.summary}
              <br />
              {text('Geändert', 'Modified')}: {selected.updatedLabel}
            </p>
            <button type="button" onClick={selected.onOpen} className={`${buttonPrimary} w-full`}>
              {openLabel}
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            <section>
              <h3 className="mb-1 text-[11px] font-semibold text-slate-500">{text('Tabellen', 'Tables')}</h3>
              {selected.tables.length === 0 ? (
                <p className="text-[11px] text-slate-400">{text('Noch keine Tabellen.', 'No tables yet.')}</p>
              ) : (
                <ul className="space-y-0.5 font-mono text-[11px]">
                  {selected.tables.map((name, i) => (
                    <li key={`${name}-${i}`} className="truncate">
                      {name}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {selected.preview && (
              <section>
                <h3 className="mb-1 text-[11px] font-semibold text-slate-500">{text('Letzte Abfrage', 'Last query')}</h3>
                <pre className="max-h-40 overflow-hidden p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono text-[11px] whitespace-pre-wrap break-words">
                  {selected.preview.slice(0, 600)}
                </pre>
              </section>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
