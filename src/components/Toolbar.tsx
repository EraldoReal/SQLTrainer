import React, { useState } from 'react';
import {
  ChevronDown,
  Clock,
  FolderOpen,
  GraduationCap,
  HelpCircle,
  Keyboard,
  LayoutGrid,
  Moon,
  Network,
  RefreshCw,
  Save,
  Scale,
  Search,
  Sun,
  Terminal,
} from 'lucide-react';
import { Language, getTranslations, localizeText } from '../i18n/translations';
import { RecentFileEntry, isTauriEnvironment } from '../utils/fileManager';
import { formatShortcut } from '../utils/shortcuts';
import { buttonGhost, kbd } from './ui/styles';
import { useDismiss } from './ui/useDismiss';

export type WorkspaceMode = 'hub' | 'free' | 'tasks' | 'erd';

interface ToolbarProps {
  language: Language;
  onLanguageChange: (lang: Language) => void;
  theme: 'light' | 'dark';
  onThemeChange: (theme: 'light' | 'dark') => void;
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  hasUnsavedChanges: boolean;
  onOpenFile: () => void;
  onSaveFile: () => void;
  recentFiles: RecentFileEntry[];
  onClearRecentFiles: () => void;
  onOpenCommands: () => void;
  onOpenShortcuts: () => void;
  onOpenImpressum: () => void;
  onCheckUpdates?: () => void;
}

const MODES = [
  { id: 'hub', icon: LayoutGrid, de: 'Hub', en: 'Hub' },
  { id: 'free', icon: Terminal, de: 'SQL-Editor', en: 'SQL Editor' },
  { id: 'tasks', icon: GraduationCap, de: 'Aufgaben', en: 'Tasks' },
  { id: 'erd', icon: Network, de: 'ER-Designer', en: 'ER Designer' },
] as const;

const menuPanel =
  'absolute right-0 top-full mt-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-40 overflow-hidden';
const menuItem =
  'w-full flex items-center gap-2 px-3 py-1.5 text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer';

export const Toolbar: React.FC<ToolbarProps> = ({
  language,
  onLanguageChange,
  theme,
  onThemeChange,
  mode,
  onModeChange,
  hasUnsavedChanges,
  onOpenFile,
  onSaveFile,
  recentFiles,
  onClearRecentFiles,
  onOpenCommands,
  onOpenShortcuts,
  onOpenImpressum,
  onCheckUpdates,
}) => {
  const t = getTranslations(language);
  const [menu, setMenu] = useState<'recent' | 'help' | null>(null);
  const menuRef = useDismiss<HTMLDivElement>(menu !== null, () => setMenu(null));
  const inTauri = isTauriEnvironment();
  const isEditor = mode === 'free' || mode === 'tasks';

  return (
    <header className="relative z-30 flex items-center gap-2 h-11 px-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 select-none">
      <button
        type="button"
        onClick={() => onModeChange('hub')}
        title={localizeText(language, 'Hub öffnen', 'Open Hub')}
        className="hidden sm:block px-1.5 font-mono text-[13px] font-bold tracking-tight text-slate-900 dark:text-slate-100 cursor-pointer"
      >
        SQL<span className="text-blue-600 dark:text-blue-400">_</span>Trainer
      </button>

      <nav
        aria-label={localizeText(language, 'Ansicht', 'View')}
        className="flex items-stretch self-stretch gap-0.5 sm:ml-2"
      >
        {MODES.map(({ id, icon: Icon, de, en }) => (
          <button
            key={id}
            type="button"
            onClick={() => onModeChange(id)}
            aria-current={mode === id ? 'page' : undefined}
            title={localizeText(language, de, en)}
            className={`inline-flex items-center gap-1.5 px-2.5 border-b-2 text-xs font-medium transition-colors cursor-pointer ${
              mode === id
                ? 'border-blue-600 dark:border-blue-400 text-slate-900 dark:text-slate-100'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{localizeText(language, de, en)}</span>
          </button>
        ))}
      </nav>

      <div className="flex-1 flex justify-center min-w-0">
        <button
          type="button"
          onClick={onOpenCommands}
          className="flex items-center gap-2 h-7 w-full max-w-72 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer"
        >
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="flex-1 text-left truncate">
            {localizeText(language, 'Befehle suchen…', 'Search commands…')}
          </span>
          <span className={`${kbd} hidden sm:inline-flex`}>{formatShortcut('mod+K')}</span>
        </button>
      </div>

      <div ref={menuRef} className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={onOpenFile}
          title={`${localizeText(language, 'SQL- oder SQLite-Datei öffnen', 'Open SQL or SQLite file')} (${formatShortcut('mod+O')})`}
          className={buttonGhost}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">{localizeText(language, 'Öffnen', 'Open')}</span>
        </button>

        {isEditor && (
          <button
            type="button"
            onClick={onSaveFile}
            title={`${t.controls.save} (${formatShortcut('mod+S')})`}
            className={buttonGhost}
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t.controls.save}</span>
            {hasUnsavedChanges && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-500"
                title={localizeText(language, 'Ungespeicherte Änderungen', 'Unsaved changes')}
              />
            )}
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu(menu === 'recent' ? null : 'recent')}
            aria-expanded={menu === 'recent'}
            title={localizeText(language, 'Zuletzt verwendet', 'Recent files')}
            className={buttonGhost}
          >
            <Clock className="w-3.5 h-3.5" />
            <ChevronDown className="w-3 h-3" />
          </button>
          {menu === 'recent' && (
            <div className={`${menuPanel} w-64`}>
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-semibold">
                  {localizeText(language, 'Zuletzt verwendet', 'Recent Files')}
                </span>
                {recentFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearRecentFiles();
                      setMenu(null);
                    }}
                    className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    {t.controls.clear}
                  </button>
                )}
              </div>
              <div className="max-h-56 overflow-y-auto py-1">
                {recentFiles.length === 0 ? (
                  <p className="px-3 py-2 text-[11px] text-slate-400 text-center">
                    {localizeText(language, 'Keine zuletzt geöffneten Dateien.', 'No recent files.')}
                  </p>
                ) : (
                  recentFiles.map((file) => (
                    <button
                      key={`${file.name}-${file.openedAt}`}
                      type="button"
                      onClick={() => {
                        setMenu(null);
                        onOpenFile();
                      }}
                      className={`${menuItem} justify-between`}
                    >
                      <span className="font-mono text-[11px] truncate">{file.name}</span>
                      <span className="text-[10px] uppercase font-mono text-slate-400 shrink-0">
                        {file.kind}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <span className="w-px h-4 mx-1 bg-slate-200 dark:bg-slate-700" />

        <button
          type="button"
          onClick={() => onLanguageChange(language === 'de' ? 'en' : 'de')}
          title={localizeText(language, 'Switch to English', 'Auf Deutsch wechseln')}
          className={`${buttonGhost} font-mono`}
        >
          {language.toUpperCase()}
        </button>

        <button
          type="button"
          onClick={() => onThemeChange(theme === 'light' ? 'dark' : 'light')}
          title={theme === 'light' ? t.controls.themeDark : t.controls.themeLight}
          aria-label={theme === 'light' ? t.controls.themeDark : t.controls.themeLight}
          className={buttonGhost}
        >
          {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenu(menu === 'help' ? null : 'help')}
            aria-expanded={menu === 'help'}
            title={localizeText(language, 'Hilfe & Impressum', 'Help & Legal Notice')}
            className={buttonGhost}
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
          {menu === 'help' && (
            <div className={`${menuPanel} w-52 py-1`}>
              <button
                type="button"
                onClick={() => {
                  setMenu(null);
                  onOpenShortcuts();
                }}
                className={menuItem}
              >
                <Keyboard className="w-3.5 h-3.5 text-slate-500" />
                <span>{localizeText(language, 'Tastenkürzel', 'Keyboard shortcuts')}</span>
              </button>
              {inTauri && (
                <button
                  type="button"
                  onClick={() => {
                    setMenu(null);
                    onCheckUpdates?.();
                  }}
                  className={menuItem}
                >
                  <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                  <span>{localizeText(language, 'Nach Updates suchen', 'Check for Updates')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenu(null);
                  onOpenImpressum();
                }}
                className={menuItem}
              >
                <Scale className="w-3.5 h-3.5 text-slate-500" />
                <span>{localizeText(language, 'Über / Impressum', 'About / Imprint')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
