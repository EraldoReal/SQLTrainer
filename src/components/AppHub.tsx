import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  Database,
  FolderOpen,
  GraduationCap,
  Network,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { DatabasePreset } from '../types/sql';
import { Language, localizeText } from '../i18n/translations';
import {
  getLearningPaths,
  getNextIncompleteLecture,
  type LearningPathId,
} from '../data/learningPaths';
import type { SavedDatabaseProject } from '../utils/savedDbStore';
import type { SavedErdModel } from '../utils/savedErdStore';
import { formatShortcut, isTypingTarget } from '../utils/shortcuts';
import { useStoredState } from '../utils/useStoredState';
import { HubList, type HubItem } from './HubList';
import { buttonPrimary, buttonSecondary, textInput } from './ui/styles';

export interface AppHubProps {
  language: Language;
  presets: DatabasePreset[];
  completedIds: string[];
  savedProjects: SavedDatabaseProject[];
  activeProjectId: string | null;
  savedErdModels: SavedErdModel[];
  onCreateEmptyProject: (name: string) => void;
  onOpenSavedProject: (project: SavedDatabaseProject) => void;
  onRenameProject: (id: string, newName: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onExportProjectDb: (project: SavedDatabaseProject) => void;
  onOpenSavedErdModel: (model: SavedErdModel) => void;
  onRenameErdModel: (id: string, newName: string) => void;
  onDeleteErdModel: (id: string) => void;
  onSelectFreeDatabase: (dbId: string) => void;
  onOpenFile: () => void;
  onOpenErd: () => void;
  onStartLearningPath: (pathId: LearningPathId, taskId: string, databaseId: string) => void;
  onResetPathProgress: (taskIds: string[]) => void;
}

const SOURCE_BADGES: Record<
  SavedDatabaseProject['source'],
  { labelDe: string; labelEn: string; classes: string }
> = {
  erd: {
    labelDe: 'ER-Designer',
    labelEn: 'ER Designer',
    classes:
      'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
  },
  empty: {
    labelDe: 'Leer',
    labelEn: 'Empty',
    classes:
      'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  clone: {
    labelDe: 'Kopie',
    labelEn: 'Copy',
    classes:
      'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
  },
  import: {
    labelDe: 'Import',
    labelEn: 'Import',
    classes:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
};

const PATH_ACCENT_CLASSES: Record<number, string> = {
  1: 'from-blue-500 to-cyan-500',
  2: 'from-emerald-500 to-teal-500',
  3: 'from-violet-500 to-purple-500',
  4: 'from-amber-500 to-orange-500',
  5: 'from-rose-500 to-pink-500',
};

function formatUpdatedAt(timestamp: number, language: Language): string {
  try {
    return new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-US', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleDateString();
  }
}

type Section = 'databases' | 'erd' | 'paths' | 'practice';

export const AppHub: React.FC<AppHubProps> = ({
  language,
  presets,
  completedIds,
  savedProjects,
  activeProjectId,
  savedErdModels,
  onCreateEmptyProject,
  onOpenSavedProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onExportProjectDb,
  onOpenSavedErdModel,
  onRenameErdModel,
  onDeleteErdModel,
  onSelectFreeDatabase,
  onOpenFile,
  onOpenErd,
  onStartLearningPath,
  onResetPathProgress,
}) => {
  const learningPaths = getLearningPaths();
  const completedSet = new Set(completedIds);
  const text = (de: string, en: string) => localizeText(language, de, en);

  const [storedSection, setSection] = useStoredState<string>('hubSection', 'databases');
  const section = (
    ['databases', 'erd', 'paths', 'practice'].includes(storedSection) ? storedSection : 'databases'
  ) as Section;
  const [search, setSearch] = useState('');
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [newDbName, setNewDbName] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);

  const lectureIds = new Set(learningPaths.flatMap((path) => path.lectures.map((l) => l.taskId)));
  const solved = Array.from(lectureIds).filter((id) => completedSet.has(id)).length;
  const schoolPresets = presets.filter((p) => p.id !== 'leer');
  const query = search.trim().toLowerCase();
  const isList = section === 'databases' || section === 'erd';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || isTypingTarget(e.target)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleOpenCreateForm = () => {
    setNewDbName('');
    setIsCreatingNew(true);
  };

  const handleSubmitCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDbName.trim();
    if (!trimmed) return;
    onCreateEmptyProject(trimmed);
    setNewDbName('');
    setIsCreatingNew(false);
  };

  const count = (n: number, one: [string, string], many: [string, string]) =>
    `${n.toLocaleString(language === 'de' ? 'de-DE' : 'en-US')} ${n === 1 ? text(...one) : text(...many)}`;

  const databaseItems: HubItem[] = savedProjects
    .filter(
      (p) =>
        !query ||
        p.name.toLowerCase().includes(query) ||
        p.tableNames.some((name) => name.toLowerCase().includes(query))
    )
    .map((project) => {
      const badge = SOURCE_BADGES[project.source] ?? SOURCE_BADGES.empty;
      return {
        id: project.id,
        name: project.name,
        updatedAt: project.updatedAt,
        updatedLabel: formatUpdatedAt(project.updatedAt, language),
        badge: { label: text(badge.labelDe, badge.labelEn), classes: badge.classes },
        isActive: project.id === activeProjectId,
        numbers: [project.tableCount, project.rowCountTotal],
        summary: `${count(project.tableCount, ['Tabelle', 'table'], ['Tabellen', 'tables'])} · ${count(project.rowCountTotal, ['Zeile', 'row'], ['Zeilen', 'rows'])}`,
        tables: project.tableNames,
        preview: project.lastSql.trim() || undefined,
        onOpen: () => onOpenSavedProject(project),
        onRename: (name) => onRenameProject(project.id, name),
        onDuplicate: () => onDuplicateProject(project.id),
        onExport: () => onExportProjectDb(project),
        onDelete: () => onDeleteProject(project.id),
      };
    });

  const erdItems: HubItem[] = savedErdModels
    .filter(
      (m) =>
        !query ||
        m.name.toLowerCase().includes(query) ||
        m.entities.some((entity) => entity.name.toLowerCase().includes(query))
    )
    .map((model) => ({
      id: model.id,
      name: model.name,
      updatedAt: model.updatedAt,
      updatedLabel: formatUpdatedAt(model.updatedAt, language),
      numbers: [model.entities.length, model.relations.length],
      summary: `${count(model.entities.length, ['Tabelle', 'table'], ['Tabellen', 'tables'])} · ${count(model.relations.length, ['Beziehung', 'relation'], ['Beziehungen', 'relations'])}`,
      tables: model.entities.map((entity) => entity.name),
      onOpen: () => onOpenSavedErdModel(model),
      onRename: (name) => onRenameErdModel(model.id, name),
      onDelete: () => onDeleteErdModel(model.id),
    }));

  const sections = [
    { id: 'databases', icon: Database, label: text('Datenbanken', 'Databases'), meta: String(savedProjects.length) },
    { id: 'erd', icon: Network, label: text('ER-Modelle', 'ER Models'), meta: String(savedErdModels.length) },
    { id: 'paths', icon: GraduationCap, label: text('Lernpfade', 'Learning Paths'), meta: `${solved}/${lectureIds.size}` },
    { id: 'practice', icon: BookOpen, label: text('Übungsdatenbanken', 'Practice Databases'), meta: String(schoolPresets.length) },
  ] as const;

  const title = {
    databases: text('Meine Datenbanken', 'My Databases'),
    erd: text('Meine ER-Modelle', 'My ER Models'),
    paths: text(
      `Lernpfade (${learningPaths.length} Pfade · ${lectureIds.size} Aufgaben)`,
      `Learning Paths (${learningPaths.length} paths · ${lectureIds.size} tasks)`
    ),
    practice: text('Übungsdatenbanken', 'Practice Databases'),
  }[section];

  const presetButtons = (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
      {schoolPresets.map((preset) => (
        <button
          key={preset.id}
          type="button"
          onClick={() => onSelectFreeDatabase(preset.id)}
          className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-left hover:border-blue-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors cursor-pointer"
        >
          <Database className="w-4 h-4 mt-0.5 shrink-0 text-blue-600 dark:text-blue-400" />
          <span className="min-w-0">
            <span className="block text-xs font-semibold">{text(preset.nameDe, preset.nameEn)}</span>
            <span className="block mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {text(preset.descriptionDe, preset.descriptionEn)}
            </span>
          </span>
        </button>
      ))}
    </div>
  );

  const emptyState = (heading: string, hint: string, actions: React.ReactNode) => (
    <div className="max-w-xl mx-auto py-10 text-center space-y-3">
      <h2 className="text-sm font-semibold">{heading}</h2>
      <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>
      <div className="flex flex-wrap justify-center gap-2">{actions}</div>
    </div>
  );

  const noMatch = (
    <p className="py-10 text-center text-xs text-slate-500">
      {text('Nichts passt zur Suche.', 'Nothing matches the search.')}
    </p>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col md:flex-row bg-white dark:bg-slate-900">
      {/* Source list */}
      <aside className="shrink-0 flex flex-col md:w-56 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
        <nav
          aria-label={text('Bereiche', 'Sections')}
          className="flex md:flex-col gap-0.5 p-2 overflow-x-auto"
        >
          {sections.map(({ id, icon: Icon, label, meta }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSection(id);
                setSearch('');
              }}
              aria-current={section === id ? 'page' : undefined}
              className={`flex items-center gap-2 h-8 px-2.5 rounded-md text-xs font-medium whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer ${
                section === id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="flex-1 text-left">{label}</span>
              <span className="font-mono text-[10px] opacity-70">{meta}</span>
            </button>
          ))}
        </nav>

        <div className="hidden md:block mt-auto p-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
          <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>{text('Lernfortschritt', 'Progress')}</span>
            <span className="font-mono">
              {solved} / {lectureIds.size}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-600"
              style={{ width: `${lectureIds.size ? (solved / lectureIds.size) * 100 : 0}%` }}
            />
          </div>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800">
          <h1 className="mr-auto text-sm font-semibold">{title}</h1>
          {isList && (
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearch('');
                    e.currentTarget.blur();
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    document.querySelector<HTMLElement>('[data-hub-row][tabindex="0"]')?.focus();
                  }
                }}
                aria-label={text('Liste durchsuchen', 'Search list')}
                placeholder={`${text('Suchen', 'Search')}  ( / )`}
                className={`${textInput} w-44 pl-7`}
              />
            </div>
          )}
          <button type="button" onClick={handleOpenCreateForm} className={buttonPrimary}>
            <Plus className="w-3.5 h-3.5" />
            <span>{text('Neue leere Datenbank', 'New Empty Database')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenFile}
            title={`${text(
              '.sql-Datei (z. B. MySQL-Workbench-Export) oder SQLite-Datei auswählen',
              'Choose a .sql file (e.g. MySQL Workbench dump) or SQLite file'
            )} (${formatShortcut('mod+O')})`}
            className={buttonSecondary}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{text('Datenbank öffnen', 'Open Database')}</span>
          </button>
          <button type="button" onClick={onOpenErd} className={buttonSecondary}>
            <Network className="w-3.5 h-3.5" />
            <span>{text('Neues ER-Modell', 'New ER Model')}</span>
          </button>
        </div>

        {isCreatingNew && (
          <form
            onSubmit={handleSubmitCreate}
            className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40"
          >
            <label htmlFor="new-db-name" className="text-xs font-semibold">
              {text('Name der neuen Datenbank:', 'New database name:')}
            </label>
            <input
              id="new-db-name"
              autoFocus
              value={newDbName}
              onChange={(e) => setNewDbName(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setIsCreatingNew(false)}
              placeholder={text('z. B. Vereinsverwaltung, Bibliothek…', 'e.g. Library, Club_DB…')}
              className={`${textInput} flex-1 min-w-48`}
            />
            <button type="submit" disabled={!newDbName.trim()} className={buttonPrimary}>
              <Check className="w-3.5 h-3.5" />
              <span>{text('Erstellen & öffnen', 'Create & Open')}</span>
            </button>
            <button type="button" onClick={() => setIsCreatingNew(false)} className={buttonSecondary}>
              <X className="w-3.5 h-3.5" />
              <span>{text('Abbrechen', 'Cancel')}</span>
            </button>
          </form>
        )}

        {section === 'databases' &&
          (databaseItems.length > 0 ? (
            <HubList
              key="databases"
              language={language}
              items={databaseItems}
              columns={[text('Tabellen', 'Tables'), text('Zeilen', 'Rows')]}
              openLabel={text('Öffnen', 'Open')}
            />
          ) : (
            <div className="flex-1 overflow-y-auto p-4">
              {query ? (
                noMatch
              ) : (
                <>
                  {emptyState(
                    text('Noch keine eigenen Datenbanken', 'No saved databases yet'),
                    text(
                      'Öffne eine .sql-Datei (z. B. aus MySQL Workbench) oder lege eine leere Datenbank an. Alles wird automatisch auf deinem Gerät gespeichert.',
                      'Open a .sql file (e.g. from MySQL Workbench) or create an empty database. Everything is saved on your device automatically.'
                    ),
                    <>
                      <button type="button" onClick={onOpenFile} className={buttonPrimary}>
                        <FolderOpen className="w-3.5 h-3.5" />
                        {text('SQL-Datei auswählen', 'Choose SQL file')}
                      </button>
                      <button type="button" onClick={handleOpenCreateForm} className={buttonSecondary}>
                        <Plus className="w-3.5 h-3.5" />
                        {text('Erste Datenbank anlegen', 'Create first database')}
                      </button>
                    </>
                  )}
                  <div className="max-w-3xl mx-auto space-y-2">
                    <h2 className="text-xs font-semibold text-slate-500">
                      {text('Oder direkt mit einer Übungsdatenbank starten', 'Or start with a practice database')}
                    </h2>
                    {presetButtons}
                  </div>
                </>
              )}
            </div>
          ))}

        {section === 'erd' &&
          (erdItems.length > 0 ? (
            <HubList
              key="erd"
              language={language}
              items={erdItems}
              columns={[text('Tabellen', 'Tables'), text('Beziehungen', 'Relations')]}
              openLabel={text('Im ER-Designer öffnen', 'Open in ER Designer')}
            />
          ) : (
            <div className="flex-1 overflow-y-auto p-4">
              {query
                ? noMatch
                : emptyState(
                    text('Noch keine ER-Modelle gespeichert', 'No saved ER models yet'),
                    text(
                      'Entwirf Tabellen und Beziehungen im ER-Designer und erzeuge daraus direkt eine Datenbank.',
                      'Design tables and relationships in the ER designer and generate a database from them.'
                    ),
                    <button type="button" onClick={onOpenErd} className={buttonPrimary}>
                      <Network className="w-3.5 h-3.5" />
                      {text('Neues ER-Modell entwerfen', 'Design new ER model')}
                    </button>
                  )}
            </div>
          ))}

        {section === 'paths' && (
          <div className="flex-1 overflow-y-auto p-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
            {learningPaths.map((path) => {
              const total = path.lectures.length;
              const completedInPath = path.lectures.filter((lec) =>
                completedSet.has(lec.taskId)
              ).length;
              const percent = total > 0 ? Math.round((completedInPath / total) * 100) : 0;
              const nextLecture = getNextIncompleteLecture(path.id, completedIds);
              const targetLecture = nextLecture ?? path.lectures[0];
              const isAllDone = nextLecture === null && total > 0;
              const pathTaskIds = path.lectures.map((lec) => lec.taskId);

              return (
                <div
                  key={path.id}
                  className="flex flex-col justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {localizeText(language, path.titleDe, path.titleEn)}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                          {localizeText(language, path.descriptionDe, path.descriptionEn)}
                        </p>
                      </div>
                      {isAllDone && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                          <CheckCircle2 className="w-3 h-3" />
                          {localizeText(language, 'Abgeschlossen', 'Completed')}
                        </span>
                      )}
                    </div>

                    {/* Keywords */}
                    <div className="flex flex-wrap gap-1">
                      {path.keywords.map((kw) => (
                        <span
                          key={kw}
                          className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>

                    {/* Progress bar */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-medium text-slate-600 dark:text-slate-400">
                          {completedInPath} / {total}{' '}
                          {localizeText(language, 'Lektionen gelöst', 'lectures solved')}
                        </span>
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                          {percent}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${
                            PATH_ACCENT_CLASSES[path.number] ?? 'from-blue-500 to-indigo-500'
                          } transition-all duration-300`}
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>

                    {/* Next lecture preview */}
                    {targetLecture && (
                      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 text-xs">
                        <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                          {targetLecture.label}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300 truncate">
                          {localizeText(
                            language,
                            targetLecture.task.titleDe,
                            targetLecture.task.titleEn
                          )}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {completedInPath > 0 ? (
                      <button
                        type="button"
                        onClick={() => onResetPathProgress(pathTaskIds)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>
                          {localizeText(
                            language,
                            'Fortschritt zurücksetzen',
                            'Reset progress'
                          )}
                        </span>
                      </button>
                    ) : (
                      <span />
                    )}

                    {targetLecture && (
                      <button
                        type="button"
                        onClick={() =>
                          onStartLearningPath(
                            path.id,
                            targetLecture.taskId,
                            targetLecture.task.databaseId
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors"
                      >
                        <span>
                          {isAllDone
                            ? localizeText(language, 'Nochmal üben →', 'Practice again →')
                            : localizeText(language, 'Weiterlernen →', 'Continue learning →')}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}

        {section === 'practice' && <div className="flex-1 overflow-y-auto p-4">{presetButtons}</div>}
      </main>
    </div>
  );
};
