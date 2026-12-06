import React, { useState } from 'react';
import {
  BookOpen,
  Check,
  Database,
  FolderPlus,
  PanelBottom,
  PanelLeft,
  Pencil,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type { DatabasePreset } from '../types/sql';
import { Language, getTranslations, localizeText } from '../i18n/translations';
import { formatShortcut } from '../utils/shortcuts';
import { buttonActive, buttonGhost, buttonPrimary, buttonSecondary, textInput } from './ui/styles';

interface EditorToolbarProps {
  language: Language;
  presets: DatabasePreset[];
  activeDatabaseId: string;
  customFileName: string | null;
  activeProjectId: string | null;
  activeProjectName: string | null;
  savedProjects: { id: string; name: string }[];
  hasSelection: boolean;
  canRun: boolean;
  schemaOpen: boolean;
  resultsOpen: boolean;
  helpOpen: boolean;
  onRun: () => void;
  onSelectDatabase: (dbId: string) => void;
  onSelectProject: (projectId: string) => void;
  onResetDatabase: () => void;
  onSaveAsProject: (name: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onToggleSchema: () => void;
  onToggleResults: () => void;
  onToggleHelp: () => void;
}

export const EditorToolbar: React.FC<EditorToolbarProps> = ({
  language,
  presets,
  activeDatabaseId,
  customFileName,
  activeProjectId,
  activeProjectName,
  savedProjects,
  hasSelection,
  canRun,
  schemaOpen,
  resultsOpen,
  helpOpen,
  onRun,
  onSelectDatabase,
  onSelectProject,
  onResetDatabase,
  onSaveAsProject,
  onRenameProject,
  onToggleSchema,
  onToggleResults,
  onToggleHelp,
}) => {
  const t = getTranslations(language);
  // Name field for "save as project" and "rename project"
  const [draft, setDraft] = useState<string | null>(null);

  const startNaming = () => {
    const preset = presets.find((p) => p.id === activeDatabaseId);
    setDraft(
      activeProjectName ??
        customFileName?.replace(/\.(sql|sqlite|db)$/i, '') ??
        (preset
          ? localizeText(language, preset.nameDe, preset.nameEn)
          : localizeText(language, 'Mein Projekt', 'My Project'))
    );
  };

  const submitName = (e: React.FormEvent) => {
    e.preventDefault();
    const name = draft?.trim();
    if (name) {
      if (activeProjectId) onRenameProject(activeProjectId, name);
      else onSaveAsProject(name);
    }
    setDraft(null);
  };

  const panelToggle = (active: boolean) => `${buttonGhost} ${active ? buttonActive : ''}`;

  return (
    <div className="flex items-center gap-1.5 h-10 px-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0">
      <button
        type="button"
        onClick={onToggleSchema}
        aria-pressed={schemaOpen}
        aria-label={localizeText(language, 'Schema ein-/ausblenden', 'Toggle schema')}
        title={`${localizeText(language, 'Schema ein-/ausblenden', 'Toggle schema')} (${formatShortcut('mod+B')})`}
        className={`${panelToggle(schemaOpen)} hidden! md:inline-flex!`}
      >
        <PanelLeft className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={onRun}
        disabled={!canRun}
        // Keeps the editor selection when running it with the mouse
        onMouseDown={(e) => e.preventDefault()}
        title={`${t.controls.run} (${formatShortcut('mod+enter')})`}
        className={buttonPrimary}
      >
        <Play className="w-3.5 h-3.5 fill-current" />
        <span>
          {hasSelection ? localizeText(language, 'Auswahl ausführen', 'Run selection') : t.controls.run}
        </span>
        <span className="hidden lg:inline font-mono text-[10px] opacity-75">
          {formatShortcut('mod+enter')}
        </span>
      </button>

      <span className="w-px h-5 mx-0.5 bg-slate-200 dark:bg-slate-800" />

      <Database className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
      <select
        value={activeProjectId ? `project:${activeProjectId}` : activeDatabaseId}
        onChange={(e) => {
          const value = e.target.value;
          setDraft(null);
          if (value.startsWith('project:')) onSelectProject(value.slice('project:'.length));
          else onSelectDatabase(value);
        }}
        aria-label={t.databases.label}
        className={`${textInput} min-w-0 max-w-60 font-medium`}
      >
        {savedProjects.length > 0 && (
          <optgroup label={localizeText(language, 'Meine Datenbanken', 'My Databases')}>
            {savedProjects.map((project) => (
              <option key={project.id} value={`project:${project.id}`}>
                {project.name}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label={localizeText(language, 'Übungsdatenbanken', 'Practice Databases')}>
          {presets
            .filter((p) => p.id !== 'leer' || (!activeProjectId && activeDatabaseId === 'leer'))
            .map((preset) => (
              <option key={preset.id} value={preset.id}>
                {localizeText(language, preset.nameDe, preset.nameEn)}
              </option>
            ))}
        </optgroup>
        {customFileName && !activeProjectId && (
          <option value="custom">
            {localizeText(language, `Datei: ${customFileName}`, `File: ${customFileName}`)}
          </option>
        )}
      </select>

      {draft !== null ? (
        <form onSubmit={submitName} className="flex items-center gap-1">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
            aria-label={localizeText(language, 'Projektname', 'Project name')}
            className={`${textInput} w-40`}
          />
          <button type="submit" aria-label={localizeText(language, 'Speichern', 'Save')} className={buttonPrimary}>
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDraft(null)}
            aria-label={t.controls.cancel}
            className={buttonGhost}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      ) : activeProjectId ? (
        <button
          type="button"
          onClick={startNaming}
          title={localizeText(language, 'Projekt umbenennen', 'Rename project')}
          aria-label={localizeText(language, 'Projekt umbenennen', 'Rename project')}
          className={buttonGhost}
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      ) : (
        <button
          type="button"
          onClick={startNaming}
          title={localizeText(
            language,
            'Aktuelle Datenbank als benanntes Projekt speichern',
            'Save current database as a named project'
          )}
          className={buttonSecondary}
        >
          <FolderPlus className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">
            {localizeText(language, 'Als Projekt speichern', 'Save as Project')}
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={onResetDatabase}
        title={t.controls.resetDb}
        aria-label={t.controls.resetDb}
        className={buttonGhost}
      >
        <RotateCcw className="w-3.5 h-3.5" />
      </button>

      <div className="flex-1" />

      <button
        type="button"
        onClick={onToggleResults}
        aria-pressed={resultsOpen}
        aria-label={localizeText(language, 'Ergebnis ein-/ausblenden', 'Toggle results')}
        title={`${localizeText(language, 'Ergebnis ein-/ausblenden', 'Toggle results')} (${formatShortcut('mod+J')})`}
        className={panelToggle(resultsOpen)}
      >
        <PanelBottom className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onToggleHelp}
        aria-pressed={helpOpen}
        aria-label={t.cheatsheet.title}
        title={t.cheatsheet.title}
        className={`${panelToggle(helpOpen)} hidden! lg:inline-flex!`}
      >
        <BookOpen className="w-4 h-4" />
      </button>
    </div>
  );
};
