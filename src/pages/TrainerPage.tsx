import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DatabasePreset,
  GradeResult,
  QueryHistoryEntry,
  QueryResult,
  SqlDialect,
  SqlTask,
  TableSchema,
} from '../types/sql';
import { Language, getTranslations, localizeText } from '../i18n/translations';
import { DATABASE_PRESETS } from '../data/databases';
import { SqlEngine } from '../engine/sqlEngine';
import { gradeTask } from '../engine/taskGrader';
import { exportToCsv, captureResultPng } from '../utils/exportUtils';
import {
  FileSystemFileHandleLike,
  RecentFileEntry,
  clearRecentFiles,
  getRecentFiles,
  isTauriEnvironment,
  openFile,
  type OpenedFileResult,
  saveBinaryFile,
  saveSqlFile,
} from '../utils/fileManager';
import {
  createProjectId,
  deleteSavedDatabase,
  duplicateSavedDatabase,
  listSavedDatabases,
  renameSavedDatabase,
  saveDatabaseProject,
  type SavedDatabaseProject,
} from '../utils/savedDbStore';
import {
  deleteErdModel,
  listSavedErdModels,
  renameErdModel,
  type SavedErdModel,
} from '../utils/savedErdStore';
import { Toolbar, WorkspaceMode } from '../components/Toolbar';
import { SchemaExplorer } from '../components/SchemaExplorer';
import { SqlEditor, SqlEditorHandle } from '../components/SqlEditor';
import { ResultTable } from '../components/ResultTable';
import { QueryTabs } from '../components/QueryTabs';
import {
  closeTab,
  createTab,
  createWorkspace,
  isBlankSql,
  loadScratchWorkspace,
  nextTabTitle,
  openInTab,
  saveScratchWorkspace,
  type TabWorkspace,
} from '../utils/queryTabs';
import { databaseNameFromFile, looksLikeDatabaseScript } from '../utils/databaseImport';
import { TaskTrainer } from '../components/TaskTrainer';
import { CheatSheetSidebar } from '../components/CheatSheetSidebar';
import { ImpressumModal } from '../components/ImpressumModal';
import { AppHub } from '../components/AppHub';
import { EditorToolbar } from '../components/EditorToolbar';
import { StatusBar, statusButton } from '../components/StatusBar';
import { Toast, type ToastMessage } from '../components/Toast';
import { CommandPalette, type Command } from '../components/CommandPalette';
import { ShortcutHelp } from '../components/ShortcutHelp';
import { ResizeHandle } from '../components/ui/ResizeHandle';
import { useStoredState } from '../utils/useStoredState';
import { hasModKey, isTypingTarget } from '../utils/shortcuts';
import { ErdDesigner } from '../components/ErdDesigner';
import type { LearningPathId } from '../data/learningPaths';
import { loadCompletedTaskIds, resetPathProgress } from '../utils/progressStore';
import { consumeBlogHandoff } from '../utils/blogHandoff';
import {
  checkForDesktopUpdate,
  getDesktopAppVersion,
  type DesktopUpdateInfo,
} from '../utils/desktopUpdater';

export interface TrainerPageProps {
  language: Language;
  onLanguageChange: (lang: Language) => void;
  theme: 'light' | 'dark';
  onThemeChange: (theme: 'light' | 'dark') => void;
  onNavigate?: (path: string) => void;
}

const DEFAULT_QUERY_BY_DB: Record<string, string> = {
  schule: 'SELECT vorname, nachname, klasse\nFROM schueler\nORDER BY nachname ASC;',
  onlineshop: 'SELECT name, kategorie, preis\nFROM artikel\nORDER BY preis DESC;',
  kino: 'SELECT titel, genre, dauer_min\nFROM filme\nORDER BY titel ASC;',
  leer: '-- Eigene Datenbank (Leer)\n-- Erstelle Tabellen mit CREATE TABLE oder nutze links "Beispiel-Tabelle einfügen".\n',
};

interface TabOutput {
  results: QueryResult[];
  error: string | null;
}

const EMPTY_RESULTS: QueryResult[] = [];

/** Project record with the current query tabs applied. */
function withTabs(project: SavedDatabaseProject, workspace: TabWorkspace): SavedDatabaseProject {
  const active = workspace.tabs.find((tab) => tab.id === workspace.activeId);
  return {
    ...project,
    tabs: workspace.tabs,
    activeTabId: workspace.activeId,
    lastSql: active?.sql ?? '',
  };
}

function projectWorkspace(project: SavedDatabaseProject, title: string): TabWorkspace {
  return createWorkspace(project.id, project.tabs, project.activeTabId, createTab(title, project.lastSql || ''));
}

export const TrainerPage: React.FC<TrainerPageProps> = ({
  language,
  onLanguageChange,
  theme,
  onThemeChange,
  onNavigate,
}) => {
  const t = getTranslations(language);

  const engineRef = useRef<SqlEngine | null>(null);
  const editorHandleRef = useRef<SqlEditorHandle | null>(null);
  const initialSnapshotRef = useRef<Uint8Array | null>(null);

  const [isEngineReady, setIsEngineReady] = useState(false);
  const [activeDatabaseId, setActiveDatabaseId] = useState<string>(DATABASE_PRESETS[0].id);
  const [customFileName, setCustomFileName] = useState<string | null>(null);
  const [customFileContent, setCustomFileContent] = useState<string | Uint8Array | null>(null);
  const [fileHandles, setFileHandles] = useState<Record<string, FileSystemFileHandleLike>>({});

  const tabBaseTitle = localizeText(language, 'Abfrage', 'Query');
  const [workspace, setWorkspace] = useState<TabWorkspace>(() =>
    loadScratchWorkspace(createTab(`${tabBaseTitle} 1`, DEFAULT_QUERY_BY_DB.schule))
  );
  // Updated synchronously so callbacks never act on a stale set of tabs
  const workspaceRef = useRef(workspace);
  const updateWorkspace = useCallback((update: (current: TabWorkspace) => TabWorkspace) => {
    workspaceRef.current = update(workspaceRef.current);
    setWorkspace(workspaceRef.current);
  }, []);

  const activeTab =
    workspace.tabs.find((tab) => tab.id === workspace.activeId) ?? workspace.tabs[0];
  const sqlCode = activeTab.sql;
  const hasUnsavedChanges = Boolean(activeTab.dirty);
  const activeProjectId = workspace.owner;
  const fileHandle = fileHandles[activeTab.id] ?? null;

  const patchActiveTab = useCallback(
    (sql: string, dirty: boolean) => {
      updateWorkspace((current) => ({
        ...current,
        tabs: current.tabs.map((tab) =>
          tab.id === current.activeId ? { ...tab, sql, dirty } : tab
        ),
      }));
    },
    [updateWorkspace]
  );

  const dialect: SqlDialect = 'mysql';
  const [mode, setMode] = useState<WorkspaceMode>('hub');
  const [completedIds, setCompletedIds] = useState<string[]>(loadCompletedTaskIds);
  const [taskLaunchTarget, setTaskLaunchTarget] = useState<{
    pathId: LearningPathId | null;
    taskId: string | null;
  }>({ pathId: null, taskId: null });
  const [schema, setSchema] = useState<TableSchema[]>([]);
  const [outputs, setOutputs] = useState<Record<string, TabOutput>>({});
  const results = outputs[activeTab.id]?.results ?? EMPTY_RESULTS;
  const error = outputs[activeTab.id]?.error ?? null;
  const showOutput = useCallback((nextResults: QueryResult[], nextError: string | null) => {
    const id = workspaceRef.current.activeId;
    setOutputs((prev) => ({ ...prev, [id]: { results: nextResults, error: nextError } }));
  }, []);
  const clearOutputs = useCallback(() => setOutputs({}), []);
  const [history, setHistory] = useState<QueryHistoryEntry[]>([]);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(getRecentFiles);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [showPalette, setShowPalette] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const closeToast = useCallback(() => setToast(null), []);
  const closeShortcuts = useCallback(() => setShowShortcuts(false), []);

  // Layout preferences of the editor workspace
  const [schemaOpen, setSchemaOpen] = useStoredState('schemaOpen', true);
  const [schemaWidth, setSchemaWidth] = useStoredState('schemaWidth', 264);
  const [resultsOpen, setResultsOpen] = useStoredState('resultsOpen', true);
  const [resultsHeight, setResultsHeight] = useStoredState('resultsHeight', 320);
  const [helpOpen, setHelpOpen] = useStoredState(
    'helpOpen',
    typeof window !== 'undefined' && window.innerWidth >= 1280
  );
  const [cursor, setCursor] = useState({ line: 1, column: 1, selected: 0 });
  const mainRef = useRef<HTMLElement | null>(null);
  const [showImpressum, setShowImpressum] = useState(false);

  // Desktop updater state (Tauri only)
  const inTauri = isTauriEnvironment();
  const [desktopVersion, setDesktopVersion] = useState('1.0.2');
  const [updateStatus, setUpdateStatus] = useState<
    'idle' | 'checking' | 'available' | 'downloading' | 'up-to-date' | 'error'
  >('idle');
  const [availableUpdate, setAvailableUpdate] = useState<DesktopUpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);

  useEffect(() => {
    if (!inTauri) return;
    void getDesktopAppVersion().then(setDesktopVersion);
  }, [inTauri]);

  const [savedProjects, setSavedProjects] = useState<SavedDatabaseProject[]>([]);
  const savedProjectsRef = useRef<SavedDatabaseProject[]>([]);
  savedProjectsRef.current = savedProjects;
  const activeProject = savedProjects.find((p) => p.id === activeProjectId) ?? null;

  const [savedErdModels, setSavedErdModels] = useState<SavedErdModel[]>([]);
  const [activeErdModel, setActiveErdModel] = useState<SavedErdModel | null>(null);

  const showToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info') => {
    setToast({ id: Date.now(), text, kind });
  }, []);

  const upsertProjectInState = useCallback((saved: SavedDatabaseProject) => {
    setSavedProjects((prev) => {
      const exists = prev.some((p) => p.id === saved.id);
      const next = exists
        ? prev.map((p) => (p.id === saved.id ? saved : p))
        : [saved, ...prev];
      return next.sort((a, b) => b.updatedAt - a.updatedAt);
    });
  }, []);

  const computeEngineStats = useCallback(
    (
      engine: SqlEngine
    ): {
      tableCount: number;
      tableNames: string[];
      rowCountTotal: number;
    } => {
      const tables = engine.getSchema();
      const tableNames = tables.map((tbl) => tbl.name);
      let rowCountTotal = 0;
      for (const name of tableNames) {
        try {
          const escaped = `"${name.replace(/"/g, '""')}"`;
          const res = engine.execute(`SELECT COUNT(*) AS cnt FROM ${escaped};`, 'sqlite');
          const val = res[0]?.values[0]?.[0];
          if (typeof val === 'number') {
            rowCountTotal += val;
          } else if (typeof val === 'string' && !Number.isNaN(Number(val))) {
            rowCountTotal += Number(val);
          }
        } catch {
          // Ignore single-table count error
        }
      }
      return {
        tableCount: tableNames.length,
        tableNames,
        rowCountTotal,
      };
    },
    []
  );

  const persistWorkspace = useCallback(
    (current: TabWorkspace) => {
      if (current.owner === null) {
        saveScratchWorkspace(current);
        return;
      }
      const project = savedProjectsRef.current.find((p) => p.id === current.owner);
      if (
        !project ||
        (project.activeTabId === current.activeId &&
          JSON.stringify(project.tabs) === JSON.stringify(current.tabs))
      ) {
        return;
      }
      const updated = { ...withTabs(project, current), updatedAt: Date.now() };
      savedProjectsRef.current = savedProjectsRef.current.map((p) =>
        p.id === updated.id ? updated : p
      );
      upsertProjectInState(updated);
      saveDatabaseProject(updated).catch((err) => console.error('Failed to save queries:', err));
    },
    [upsertProjectInState]
  );

  // Auto-save query tabs
  useEffect(() => {
    const timer = window.setTimeout(() => persistWorkspace(workspace), 600);
    return () => window.clearTimeout(timer);
  }, [persistWorkspace, workspace]);

  useEffect(() => {
    const flush = () => persistWorkspace(workspaceRef.current);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [persistWorkspace]);

  /** Saves the open tabs and switches to the tabs of a project (or the scratch workspace). */
  const switchWorkspace = useCallback(
    (target: SavedDatabaseProject | null) => {
      const current = workspaceRef.current;
      if ((target?.id ?? null) === current.owner) return;
      persistWorkspace(current);
      updateWorkspace(() =>
        target
          ? projectWorkspace(target, `${tabBaseTitle} 1`)
          : loadScratchWorkspace(createTab(`${tabBaseTitle} 1`))
      );
      clearOutputs();
    },
    [clearOutputs, persistWorkspace, tabBaseTitle, updateWorkspace]
  );

  const openScript = useCallback(
    (title: string, sql: string) => {
      updateWorkspace((current) => openInTab(current, title, sql));
    },
    [updateWorkspace]
  );

  // Load saved database projects and ER models on mount
  useEffect(() => {
    listSavedDatabases()
      .then(setSavedProjects)
      .catch((err) => console.error('Failed to load saved databases:', err));
    setSavedErdModels(listSavedErdModels());
  }, []);

  const loadPresetIntoEngine = useCallback((preset: DatabasePreset, currentDialect: SqlDialect) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setDatabaseName(preset.id);
    engine.loadSql(preset.sql, currentDialect);
    initialSnapshotRef.current = engine.exportBinary();
    setSchema(engine.getSchema());
    clearOutputs();
  }, [clearOutputs]);

  // Initialize SqlEngine once
  useEffect(() => {
    let cancelled = false;
    const engine = new SqlEngine('schule');
    engineRef.current = engine;

    engine
      .init()
      .then(() => {
        if (cancelled) return;
        const firstPreset = DATABASE_PRESETS[0];
        loadPresetIntoEngine(firstPreset, 'mysql');
        setIsEngineReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        showOutput([], err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      engine.close();
      engineRef.current = null;
    };
  }, [loadPresetIntoEngine, showOutput]);

  const handleSelectDatabase = useCallback(
    (dbId: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      if (dbId === 'custom' && customFileContent !== null) {
        try {
          if (customFileContent instanceof Uint8Array) {
            engine.loadBinary(customFileContent);
          } else {
            engine.loadSql(customFileContent, dialect);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          showOutput([], msg);
          showToast(msg, 'error');
          return;
        }
        switchWorkspace(null);
        setActiveDatabaseId('custom');
        initialSnapshotRef.current = engine.exportBinary();
        setSchema(engine.getSchema());
        clearOutputs();
        return;
      }

      const preset = DATABASE_PRESETS.find((p) => p.id === dbId);
      if (!preset) return;
      switchWorkspace(null);
      setActiveDatabaseId(preset.id);
      loadPresetIntoEngine(preset, dialect);
      const example = DEFAULT_QUERY_BY_DB[preset.id];
      const current = workspaceRef.current;
      const tab = current.tabs.find((item) => item.id === current.activeId);
      // Only replace the editor content if the user has not written their own query
      if (
        example &&
        tab &&
        (isBlankSql(tab.sql) || Object.values(DEFAULT_QUERY_BY_DB).includes(tab.sql))
      ) {
        patchActiveTab(example, false);
      }
    },
    [
      clearOutputs,
      customFileContent,
      dialect,
      loadPresetIntoEngine,
      patchActiveTab,
      showOutput,
      showToast,
      switchWorkspace,
    ]
  );

  const handleResetDatabase = useCallback(() => {
    if (activeDatabaseId === 'custom' && customFileContent !== null && engineRef.current) {
      try {
        if (customFileContent instanceof Uint8Array) {
          engineRef.current.loadBinary(customFileContent);
        } else {
          engineRef.current.loadSql(customFileContent, dialect);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showOutput([], msg);
        showToast(msg, 'error');
        return;
      }
      initialSnapshotRef.current = engineRef.current.exportBinary();
      setSchema(engineRef.current.getSchema());
      clearOutputs();
      showToast(t.databases.resetSuccess);
      return;
    }

    const preset = DATABASE_PRESETS.find((p) => p.id === activeDatabaseId) ?? DATABASE_PRESETS[0];
    loadPresetIntoEngine(preset, dialect);
    showToast(t.databases.resetSuccess);
  }, [activeDatabaseId, clearOutputs, customFileContent, dialect, loadPresetIntoEngine, showOutput, showToast, t.databases.resetSuccess]);

  const handleExecute = useCallback(
    (overrideSql?: string) => {
      const engine = engineRef.current;
      if (!engine || !isEngineReady) return;
      const queryToRun = (overrideSql ?? sqlCode).trim();
      if (!queryToRun) return;

      const start = performance.now();
      try {
        const res = engine.execute(queryToRun, dialect);
        showOutput(res, null);
        setResultsOpen(true);
        setSchema(engine.getSchema());

        const lastRes = res[res.length - 1];
        const entry: QueryHistoryEntry = {
          id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          sql: queryToRun,
          dialect,
          databaseId: activeDatabaseId,
          executedAt: Date.now(),
          executionTimeMs: lastRes ? lastRes.executionTimeMs : performance.now() - start,
          rowCount: lastRes ? lastRes.rowCount : 0,
          success: true,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));

        if (activeProjectId) {
          const existing = savedProjectsRef.current.find((p) => p.id === activeProjectId);
          if (existing) {
            const binary = engine.exportBinary();
            const stats = computeEngineStats(engine);
            const updated: SavedDatabaseProject = {
              ...withTabs(existing, workspaceRef.current),
              updatedAt: Date.now(),
              binary,
              ...stats,
            };
            void saveDatabaseProject(updated).then(upsertProjectInState);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showOutput([], msg);
        setResultsOpen(true);
        setSchema(engine.getSchema());
        if (activeProjectId) {
          const existing = savedProjectsRef.current.find((p) => p.id === activeProjectId);
          if (existing) {
            const binary = engine.exportBinary();
            const stats = computeEngineStats(engine);
            void saveDatabaseProject({
              ...withTabs(existing, workspaceRef.current),
              updatedAt: Date.now(),
              binary,
              ...stats,
            }).then(upsertProjectInState);
          }
        }
        const entry: QueryHistoryEntry = {
          id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          sql: queryToRun,
          dialect,
          databaseId: activeDatabaseId,
          executedAt: Date.now(),
          executionTimeMs: performance.now() - start,
          rowCount: 0,
          success: false,
          error: msg,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 50));
      }
    },
    [
      activeDatabaseId,
      activeProjectId,
      computeEngineStats,
      dialect,
      isEngineReady,
      showOutput,
      setResultsOpen,
      sqlCode,
      upsertProjectInState,
    ]
  );

  /** Runs the selected text, or the whole tab when nothing is selected. */
  const runFromEditor = () => handleExecute(editorHandleRef.current?.getSelection() || undefined);

  const addTab = useCallback(
    () =>
      updateWorkspace((current) => {
        const tab = createTab(nextTabTitle(current.tabs, tabBaseTitle));
        return { ...current, tabs: [...current.tabs, tab], activeId: tab.id };
      }),
    [tabBaseTitle, updateWorkspace]
  );

  const handlePreviewTable = useCallback(
    (tableName: string) => {
      const previewQuery = `SELECT * FROM \`${tableName.replace(/`/g, '``')}\` LIMIT 50;`;
      // Never overwrite a query the user has written
      const current = workspaceRef.current;
      const tab = current.tabs.find((item) => item.id === current.activeId);
      if (tab && isBlankSql(tab.sql)) patchActiveTab(previewQuery, false);
      handleExecute(previewQuery);
    },
    [handleExecute, patchActiveTab]
  );

  const handleInsertText = useCallback((text: string) => {
    editorHandleRef.current?.insertText(text);
  }, []);

  const handleSqlChange = useCallback(
    (nextVal: string) => {
      // The editor also reports programmatic updates; those do not change anything
      const current = workspaceRef.current;
      const tab = current.tabs.find((item) => item.id === current.activeId);
      if (!tab || tab.sql === nextVal) return;
      patchActiveTab(nextVal, true);
    },
    [patchActiveTab]
  );

  /** Creates a saved project from the database currently loaded in the engine and opens it. */
  const openNewProject = useCallback(
    async (name: string, source: SavedDatabaseProject['source'], initialSql: string) => {
      const engine = engineRef.current!;
      const binary = engine.exportBinary();
      const stats = computeEngineStats(engine);
      const tab = createTab(`${tabBaseTitle} 1`, initialSql);
      const now = Date.now();
      const saved = await saveDatabaseProject({
        id: createProjectId(),
        name,
        createdAt: now,
        updatedAt: now,
        ...stats,
        source,
        binary,
        lastSql: initialSql,
        tabs: [tab],
        activeTabId: tab.id,
      });
      savedProjectsRef.current = [saved, ...savedProjectsRef.current];
      upsertProjectInState(saved);
      switchWorkspace(saved);
      initialSnapshotRef.current = binary;
      setCustomFileName(saved.name);
      setCustomFileContent(binary);
      setActiveDatabaseId('custom');
      setSchema(engine.getSchema());
      clearOutputs();
      setMode('free');
      return saved;
    },
    [clearOutputs, computeEngineStats, switchWorkspace, tabBaseTitle, upsertProjectInState]
  );

  /** Imports a `.sql` dump or SQLite file as a new saved database with an empty query. */
  const importDatabase = useCallback(
    async (file: OpenedFileResult) => {
      const engine = engineRef.current;
      if (!engine || !isEngineReady) return;
      const name = databaseNameFromFile(file.name);
      try {
        const previous = engine.exportBinary();
        engine.setDatabaseName(name);
        if (file.content instanceof Uint8Array) {
          engine.loadBinary(file.content);
        } else {
          engine.loadSql(file.content, 'mysql');
          if (engine.getSchema().length === 0) {
            engine.loadBinary(previous);
            throw new Error(
              localizeText(
                language,
                'Die Datei enthält keine Tabellen.',
                'The file does not contain any tables.'
              )
            );
          }
        }
        await openNewProject(name, 'import', '');
        showToast(
          localizeText(language, `Datenbank "${name}" geöffnet.`, `Database "${name}" opened.`)
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showOutput([], msg);
        showToast(
          localizeText(
            language,
            `Datenbank konnte nicht geöffnet werden: ${msg}`,
            `Could not open database: ${msg}`
          ),
          'error'
        );
      }
    },
    [isEngineReady, language, openNewProject, showOutput, showToast]
  );

  const handleOpenDatabase = useCallback(async () => {
    const opened = await openFile('all');
    if (!opened) return;
    setRecentFiles(getRecentFiles());
    await importDatabase(opened);
  }, [importDatabase]);

  const handleOpenFile = useCallback(async () => {
    const opened = await openFile('all');
    if (!opened) return;
    setRecentFiles(getRecentFiles());

    if (typeof opened.content !== 'string' || looksLikeDatabaseScript(opened.content)) {
      await importDatabase(opened);
      return;
    }

    openScript(opened.name, opened.content);
    const tabId = workspaceRef.current.activeId;
    // Only .sql files get a handle, so Ctrl/Cmd+S never overwrites a SQLite database
    setFileHandles((prev) => {
      const next = { ...prev };
      if (opened.handle) next[tabId] = opened.handle;
      else delete next[tabId];
      return next;
    });
    showToast(opened.name);
    if (mode === 'hub' || mode === 'erd') {
      setMode('free');
    }
  }, [importDatabase, mode, openScript, showToast]);

  const handleCreateEmptyProject = useCallback(
    async (name: string) => {
      const engine = engineRef.current;
      if (!engine || !isEngineReady) return;
      const cleanName = name.trim() || localizeText(language, 'Neue Datenbank', 'New Database');
      try {
        engine.setDatabaseName(cleanName);
        engine.loadSql('', dialect);
        const saved = await openNewProject(cleanName, 'empty', DEFAULT_QUERY_BY_DB.leer);
        showToast(
          localizeText(
            language,
            `Datenbank "${saved.name}" erstellt.`,
            `Database "${saved.name}" created.`
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showOutput([], msg);
        showToast(msg, 'error');
      }
    },
    [dialect, isEngineReady, language, openNewProject, showOutput, showToast]
  );

  const handleCreateDatabaseFromErd = useCallback(
    async (sql: string, dbName: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      const cleanName = dbName.trim() || 'erd_database';
      try {
        engine.setDatabaseName(cleanName);
        engine.loadSql(sql, dialect);
        await openNewProject(cleanName, 'erd', sql);
        showToast(
          localizeText(
            language,
            `Datenbank "${cleanName}" aus ER-Modell erstellt.`,
            `Database "${cleanName}" created from ER diagram.`
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showOutput([], msg);
        showToast(msg, 'error');
      }
    },
    [dialect, language, openNewProject, showOutput, showToast]
  );

  const handleSaveCurrentAsProject = useCallback(
    async (name: string) => {
      const engine = engineRef.current;
      if (!engine || !isEngineReady) return;
      const cleanName = name.trim() || localizeText(language, 'Mein Projekt', 'My Project');
      try {
        const binary = engine.exportBinary();
        const stats = computeEngineStats(engine);
        const now = Date.now();
        const source: SavedDatabaseProject['source'] =
          activeDatabaseId === 'custom' && customFileName
            ? 'import'
            : stats.tableCount === 0
              ? 'empty'
              : 'clone';
        const project: SavedDatabaseProject = {
          id: createProjectId(),
          name: cleanName,
          createdAt: now,
          updatedAt: now,
          ...stats,
          source,
          binary,
          lastSql: sqlCode,
        };
        persistWorkspace(workspaceRef.current);
        const saved = await saveDatabaseProject(withTabs(project, workspaceRef.current));
        savedProjectsRef.current = [saved, ...savedProjectsRef.current];
        upsertProjectInState(saved);
        updateWorkspace((current) => ({ ...current, owner: saved.id }));
        setCustomFileName(saved.name);
        setCustomFileContent(binary);
        setActiveDatabaseId('custom');
        showToast(
          localizeText(
            language,
            `Als Projekt "${saved.name}" gespeichert.`,
            `Saved as project "${saved.name}".`
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(msg, 'error');
      }
    },
    [
      activeDatabaseId,
      computeEngineStats,
      customFileName,
      isEngineReady,
      language,
      persistWorkspace,
      showToast,
      sqlCode,
      updateWorkspace,
      upsertProjectInState,
    ]
  );

  const handleOpenSavedProject = useCallback(
    (selected: SavedDatabaseProject) => {
      const engine = engineRef.current;
      if (!engine || !isEngineReady) return;
      persistWorkspace(workspaceRef.current);
      const project = savedProjectsRef.current.find((p) => p.id === selected.id) ?? selected;
      try {
        engine.setDatabaseName(project.name);
        engine.loadBinary(project.binary);
        initialSnapshotRef.current = engine.exportBinary();
        setCustomFileName(project.name);
        setCustomFileContent(project.binary);
        setActiveDatabaseId('custom');
        switchWorkspace(project);
        setSchema(engine.getSchema());
        clearOutputs();
        setMode('free');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showOutput([], msg);
        showToast(msg, 'error');
      }
    },
    [clearOutputs, isEngineReady, persistWorkspace, showOutput, showToast, switchWorkspace]
  );

  const blogHandoffCheckedRef = useRef(false);

  useEffect(() => {
    if (!isEngineReady || blogHandoffCheckedRef.current) return;
    blogHandoffCheckedRef.current = true;
    const handoff = consumeBlogHandoff();
    if (!handoff) return;

    if (handoff.type === 'editor') {
      if (handoff.dbId) {
        handleSelectDatabase(handoff.dbId);
      }
      openScript(nextTabTitle(workspaceRef.current.tabs, tabBaseTitle), handoff.sql);
      setMode('free');
    } else if (handoff.type === 'hub-project') {
      listSavedDatabases()
        .then((projects) => {
          setSavedProjects(projects);
          const target = projects.find((p) => p.id === handoff.projectId);
          if (target) {
            handleOpenSavedProject(target);
          } else {
            setMode('hub');
            showToast(
              localizeText(
                language,
                'Datenbank im Hub gespeichert.',
                'Database saved in Hub.'
              )
            );
          }
        })
        .catch((err) => {
          console.error('Failed to load blog hub project:', err);
          setMode('hub');
        });
    }
  }, [handleOpenSavedProject, handleSelectDatabase, isEngineReady, language, openScript, showToast, tabBaseTitle]);

  const handleRenameProject = useCallback(
    async (id: string, newName: string) => {
      const updated = await renameSavedDatabase(id, newName);
      if (!updated) return;
      upsertProjectInState(updated);
      if (activeProjectId === id) {
        setCustomFileName(updated.name);
        engineRef.current?.setDatabaseName(updated.name);
      }
      showToast(
        localizeText(
          language,
          `Umbenannt in "${updated.name}".`,
          `Renamed to "${updated.name}".`
        )
      );
    },
    [activeProjectId, language, showToast, upsertProjectInState]
  );

  const handleDuplicateProject = useCallback(
    async (id: string) => {
      const copy = await duplicateSavedDatabase(id);
      if (!copy) return;
      upsertProjectInState(copy);
      showToast(
        localizeText(
          language,
          `Dupliziert: "${copy.name}".`,
          `Duplicated: "${copy.name}".`
        )
      );
    },
    [language, showToast, upsertProjectInState]
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      await deleteSavedDatabase(id);
      setSavedProjects((prev) => prev.filter((p) => p.id !== id));
      savedProjectsRef.current = savedProjectsRef.current.filter((p) => p.id !== id);
      if (workspaceRef.current.owner === id) {
        updateWorkspace(() => loadScratchWorkspace(createTab(`${tabBaseTitle} 1`)));
        clearOutputs();
      }
      showToast(
        localizeText(language, 'Datenbank-Projekt gelöscht.', 'Database project deleted.')
      );
    },
    [clearOutputs, language, showToast, tabBaseTitle, updateWorkspace]
  );

  const handleRenameErdModel = useCallback(
    (id: string, newName: string) => {
      const updated = renameErdModel(id, newName);
      if (!updated) return;
      setSavedErdModels(listSavedErdModels());
      if (activeErdModel?.id === id) {
        setActiveErdModel(updated);
      }
      showToast(
        localizeText(
          language,
          `ER-Modell in "${updated.name}" umbenannt.`,
          `ER model renamed to "${updated.name}".`
        )
      );
    },
    [activeErdModel?.id, language, showToast]
  );

  const handleDeleteErdModel = useCallback(
    (id: string) => {
      const deleted = deleteErdModel(id);
      if (!deleted) return;
      setSavedErdModels(listSavedErdModels());
      if (activeErdModel?.id === id) {
        setActiveErdModel(null);
      }
      showToast(
        localizeText(language, 'ER-Modell gelöscht.', 'ER model deleted.')
      );
    },
    [activeErdModel?.id, language, showToast]
  );

  const handleExportProjectDb = useCallback(
    async (project: SavedDatabaseProject) => {
      const safeName =
        project.name
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'database';
      const saved = await saveBinaryFile(project.binary, `${safeName}.db`);
      if (saved) {
        showToast(
          localizeText(language, `Exportiert: ${saved.name}`, `Exported: ${saved.name}`)
        );
      }
    },
    [language, showToast]
  );

  const handleSaveFile = useCallback(async () => {
    const tab = activeTab;
    const suggested = /\.sql$/i.test(tab.title) ? tab.title : `${tab.title.replace(/[\\/:*?"<>|]+/g, '_')}.sql`;
    try {
      const saved = await saveSqlFile(tab.sql, fileHandle?.name || suggested, fileHandle);
      if (!saved) return;
      const handle = saved.handle;
      if (handle) setFileHandles((prev) => ({ ...prev, [tab.id]: handle }));
      updateWorkspace((current) => ({
        ...current,
        tabs: current.tabs.map((item) =>
          item.id === tab.id ? { ...item, title: saved.name, dirty: item.sql !== tab.sql } : item
        ),
      }));
      setRecentFiles(getRecentFiles());
      showToast(localizeText(language, `Gespeichert: ${saved.name}`, `Saved: ${saved.name}`));
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [activeTab, fileHandle, language, showToast, updateWorkspace]);

  const handleGradeTask = useCallback(
    async (task: SqlTask): Promise<GradeResult> => {
      const snapshot = initialSnapshotRef.current ?? engineRef.current?.exportBinary();
      if (!snapshot) {
        return {
          passed: false,
          feedbackDe: 'Datenbank ist noch nicht bereit.',
          feedbackEn: 'Database is not ready yet.',
        };
      }
      return gradeTask(snapshot, task, sqlCode, dialect);
    },
    [dialect, sqlCode]
  );

  const handleCheckUpdates = useCallback(async () => {
    if (!inTauri) {
      showToast(
        localizeText(
          language,
          `Du verwendest die aktuelle Web-Version von SQL-Trainer (v${desktopVersion}).`,
          `You are running the latest web version of SQL-Trainer (v${desktopVersion}).`
        )
      );
      return;
    }

    setUpdateStatus('checking');
    try {
      const info = await checkForDesktopUpdate();
      setDesktopVersion(info.currentVersion);
      if (info.available && info.version) {
        setAvailableUpdate(info);
        setUpdateStatus('available');
        showToast(
          localizeText(
            language,
            `Neue Version v${info.version} verfügbar! Klicke unten in der Fußzeile auf „Jetzt aktualisieren“.`,
            `New version v${info.version} available! Click "Update now" in the footer.`
          )
        );
      } else {
        setAvailableUpdate(null);
        setUpdateStatus('up-to-date');
        showToast(
          localizeText(
            language,
            `Du verwendest bereits die aktuelle Version (v${info.currentVersion}).`,
            `You are already on the latest version (v${info.currentVersion}).`
          )
        );
      }
    } catch (err) {
      setUpdateStatus('error');
      const msg = err instanceof Error ? err.message : String(err);
      showToast(
        localizeText(
          language,
          `Update-Prüfung fehlgeschlagen: ${msg}`,
          `Update check failed: ${msg}`
        ),
        'error'
      );
    }
  }, [desktopVersion, inTauri, language, showToast]);

  const handleInstallUpdate = useCallback(async () => {
    if (!availableUpdate?.installAndRestart) return;
    setUpdateStatus('downloading');
    setUpdateProgress(0);
    try {
      await availableUpdate.installAndRestart((pct) => {
        setUpdateProgress(pct);
      });
    } catch (err) {
      setUpdateStatus('error');
      const msg = err instanceof Error ? err.message : String(err);
      showToast(
        localizeText(
          language,
          `Update-Installation fehlgeschlagen: ${msg}`,
          `Update installation failed: ${msg}`
        ),
        'error'
      );
    }
  }, [availableUpdate, language, showToast]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const isEditor = mode === 'free' || mode === 'tasks';
      let action: (() => void) | null = null;

      if (hasModKey(e) && !e.altKey && !e.shiftKey) {
        if (key === 'k') action = () => setShowPalette((open) => !open);
        else if (key === 'o') action = () => void handleOpenFile();
        else if (key === 's' && isEditor) action = () => void handleSaveFile();
        else if (key === 'b' && isEditor) action = () => setSchemaOpen((open) => !open);
        else if (key === 'j' && isEditor) action = () => setResultsOpen((open) => !open);
      } else if (e.altKey && !e.metaKey && !e.ctrlKey && isEditor) {
        // `code` because Option changes the produced character on macOS
        const digit = /^Digit([1-9])$/.exec(e.code);
        if (e.code === 'KeyN') action = addTab;
        else if (digit) {
          const tab = workspaceRef.current.tabs[Number(digit[1]) - 1];
          if (tab) action = () => updateWorkspace((current) => ({ ...current, activeId: tab.id }));
        }
      } else if (e.key === '?' && !isTypingTarget(e.target)) {
        action = () => setShowShortcuts(true);
      }

      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [addTab, handleOpenFile, handleSaveFile, mode, setResultsOpen, setSchemaOpen, updateWorkspace]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // Tabs are auto-saved; only changes missing from an opened file can be lost track of
      if (!workspace.tabs.some((tab) => tab.dirty && fileHandles[tab.id])) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [fileHandles, workspace.tabs]);

  // Listen for Tauri native menu events if running inside Tauri
  useEffect(() => {
    if (!isTauriEnvironment()) return;
    const tauriWindow = window as unknown as {
      __TAURI__?: {
        event?: {
          listen?: (
            event: string,
            handler: (ev: { payload: string }) => void
          ) => Promise<() => void>;
        };
      };
    };

    const listen = tauriWindow.__TAURI__?.event?.listen;
    if (typeof listen !== 'function') return;

    let unlisten: (() => void) | undefined;
    listen('tauri://menu-action', (event) => {
      switch (event.payload) {
        case 'open':
          void handleOpenFile();
          break;
        case 'save':
          void handleSaveFile();
          break;
        case 'toggle-dark-mode':
          onThemeChange(theme === 'light' ? 'dark' : 'light');
          break;
        case 'reset-db':
          handleResetDatabase();
          break;
        case 'check-updates':
          handleCheckUpdates();
          break;
        case 'about':
          setShowImpressum(true);
          break;
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      unlisten?.();
    };
  }, [
    handleCheckUpdates,
    handleOpenFile,
    handleResetDatabase,
    handleSaveFile,
    onThemeChange,
    theme,
  ]);

  const isEditorMode = mode === 'free' || mode === 'tasks';
  const lastResult = results[results.length - 1];
  const databaseLabel = (() => {
    if (activeProject) return activeProject.name;
    const preset = DATABASE_PRESETS.find((p) => p.id === activeDatabaseId);
    return preset ? localizeText(language, preset.nameDe, preset.nameEn) : customFileName ?? '';
  })();

  const buildCommands = (): Command[] => {
    const text = (de: string, en: string) => localizeText(language, de, en);
    const view = text('Ansicht', 'View');
    const actions = text('Aktionen', 'Actions');
    const databases = text('Meine Datenbanken', 'My Databases');
    const practice = text('Übungsdatenbanken', 'Practice Databases');
    const editorActions: Command[] = [
      { id: 'run', group: actions, label: text('SQL ausführen', 'Run SQL'), shortcut: 'mod+enter', run: runFromEditor },
      { id: 'tab', group: actions, label: text('Neuer Abfrage-Tab', 'New query tab'), shortcut: 'alt+N', run: addTab },
      { id: 'save', group: actions, label: text('Abfrage als Datei speichern', 'Save query to file'), shortcut: 'mod+S', run: () => void handleSaveFile() },
      { id: 'reset', group: actions, label: t.controls.resetDb, run: handleResetDatabase },
      { id: 'schema', group: view, label: text('Schema ein-/ausblenden', 'Toggle schema'), shortcut: 'mod+B', run: () => setSchemaOpen((open) => !open) },
      { id: 'results', group: view, label: text('Ergebnis ein-/ausblenden', 'Toggle results'), shortcut: 'mod+J', run: () => setResultsOpen((open) => !open) },
      { id: 'help', group: view, label: text('SQL-Spickzettel ein-/ausblenden', 'Toggle SQL cheat sheet'), run: () => setHelpOpen((open) => !open) },
    ];
    return [
      ...(isEditorMode ? editorActions : []),
      { id: 'open', group: actions, label: text('Datenbank oder SQL-Datei öffnen', 'Open database or SQL file'), keywords: 'import dump', shortcut: 'mod+O', run: () => void handleOpenFile() },
      { id: 'new', group: actions, label: text('Neue leere Datenbank', 'New empty database'), keywords: 'create', run: () => void handleCreateEmptyProject('') },
      { id: 'go-hub', group: view, label: 'Hub', run: () => setMode('hub') },
      { id: 'go-sql', group: view, label: text('SQL-Editor', 'SQL editor'), run: () => setMode('free') },
      { id: 'go-tasks', group: view, label: text('Aufgaben-Trainer', 'Task trainer'), run: () => setMode('tasks') },
      { id: 'go-erd', group: view, label: text('ER-Designer', 'ER designer'), run: () => setMode('erd') },
      { id: 'theme', group: view, label: theme === 'light' ? t.controls.themeDark : t.controls.themeLight, keywords: 'dark light theme', run: () => onThemeChange(theme === 'light' ? 'dark' : 'light') },
      { id: 'lang', group: view, label: text('Switch to English', 'Auf Deutsch wechseln'), keywords: 'sprache language', run: () => onLanguageChange(language === 'de' ? 'en' : 'de') },
      { id: 'keys', group: view, label: text('Tastenkürzel anzeigen', 'Show keyboard shortcuts'), shortcut: '?', run: () => setShowShortcuts(true) },
      ...savedProjects.map((project) => ({
        id: `project-${project.id}`,
        group: databases,
        label: project.name,
        keywords: project.tableNames.join(' '),
        run: () => handleOpenSavedProject(project),
      })),
      ...DATABASE_PRESETS.filter((preset) => preset.id !== 'leer').map((preset) => ({
        id: `preset-${preset.id}`,
        group: practice,
        label: localizeText(language, preset.nameDe, preset.nameEn),
        run: () => {
          handleSelectDatabase(preset.id);
          setMode('free');
        },
      })),
    ];
  };

  const statusLeft = isEditorMode ? (
    <>
      <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">{databaseLabel}</span>
      <span className="hidden sm:inline-flex items-center gap-1">
        <span className={`w-1.5 h-1.5 rounded-full ${activeProject ? 'bg-emerald-500' : 'bg-amber-500'}`} />
        {activeProject
          ? localizeText(language, 'Wird automatisch gespeichert', 'Saved automatically')
          : localizeText(language, 'Nicht als Projekt gespeichert', 'Not saved as a project')}
      </span>
      <span>
        {schema.length} {localizeText(language, schema.length === 1 ? 'Tabelle' : 'Tabellen', schema.length === 1 ? 'table' : 'tables')}
      </span>
    </>
  ) : (
    <span>
      {localizeText(
        language,
        'Alle Daten bleiben lokal auf deinem Gerät.',
        'All data stays locally on your device.'
      )}
    </span>
  );

  const updateText = (() => {
    switch (updateStatus) {
      case 'up-to-date':
        return localizeText(language, 'Aktuell', 'Up to date');
      case 'checking':
        return localizeText(language, 'Suche nach Updates…', 'Checking for updates…');
      case 'available':
        return localizeText(language, `v${availableUpdate?.version} verfügbar`, `v${availableUpdate?.version} available`);
      case 'downloading':
        return localizeText(language, `Lade Update ${updateProgress ?? 0} %`, `Downloading update ${updateProgress ?? 0}%`);
      case 'error':
        return localizeText(language, 'Update-Server nicht erreichbar', 'Update server unreachable');
      default:
        return null;
    }
  })();

  const statusRight = (
    <>
      {isEditorMode && (
        <>
          {lastResult && !error && (
            <span className="hidden md:inline font-mono">
              {lastResult.columns.length > 0
                ? `${lastResult.rowCount} ${t.results.rowsReturned}`
                : `${lastResult.affectedRows ?? 0} ${t.results.rowsAffected}`}
              {' · '}
              {lastResult.executionTimeMs.toFixed(1)} ms
            </span>
          )}
          {error && <span className="text-rose-600 dark:text-rose-400">{t.results.errorTitle}</span>}
          <span className="font-mono">
            {localizeText(language, 'Z', 'Ln')} {cursor.line}, {localizeText(language, 'Sp', 'Col')} {cursor.column}
            {cursor.selected > 0 && ` (${cursor.selected} ${localizeText(language, 'markiert', 'selected')})`}
          </span>
          <span className="font-mono">MySQL</span>
        </>
      )}
      {inTauri && (
        <>
          <span className="font-mono">v{desktopVersion}</span>
          {updateText && <span>{updateText}</span>}
          {updateStatus === 'available' && availableUpdate?.installAndRestart ? (
            <button type="button" onClick={() => void handleInstallUpdate()} className={`${statusButton} font-semibold text-blue-600 dark:text-blue-400`}>
              {localizeText(language, 'Jetzt aktualisieren & neu starten', 'Update now & restart')}
            </button>
          ) : (
            <button
              type="button"
              disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
              onClick={() => void handleCheckUpdates()}
              className={statusButton}
            >
              {localizeText(language, 'Nach Updates suchen', 'Check for updates')}
            </button>
          )}
        </>
      )}
    </>
  );

  return (
    <div className="flex flex-col h-screen w-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 overflow-hidden">
      <Toolbar
        language={language}
        onLanguageChange={onLanguageChange}
        theme={theme}
        onThemeChange={onThemeChange}
        mode={mode}
        onModeChange={setMode}
        hasUnsavedChanges={hasUnsavedChanges}
        onOpenFile={() => void handleOpenFile()}
        onSaveFile={() => void handleSaveFile()}
        recentFiles={recentFiles}
        onClearRecentFiles={() => {
          clearRecentFiles();
          setRecentFiles([]);
        }}
        onOpenCommands={() => setShowPalette(true)}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenImpressum={() => setShowImpressum(true)}
        onCheckUpdates={handleCheckUpdates}
      />

      {mode === 'hub' ? (
        <AppHub
          language={language}
          presets={DATABASE_PRESETS}
          completedIds={completedIds}
          savedProjects={savedProjects}
          activeProjectId={activeProjectId}
          savedErdModels={savedErdModels}
          onCreateEmptyProject={(name) => void handleCreateEmptyProject(name)}
          onOpenSavedProject={handleOpenSavedProject}
          onRenameProject={(id, newName) => void handleRenameProject(id, newName)}
          onDuplicateProject={(id) => void handleDuplicateProject(id)}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onExportProjectDb={(project) => void handleExportProjectDb(project)}
          onOpenSavedErdModel={(erdModel) => {
            setActiveErdModel(erdModel);
            setMode('erd');
          }}
          onRenameErdModel={handleRenameErdModel}
          onDeleteErdModel={handleDeleteErdModel}
          onSelectFreeDatabase={(dbId) => {
            handleSelectDatabase(dbId);
            setMode('free');
          }}
          onOpenFile={() => void handleOpenDatabase()}
          onOpenErd={() => {
            setActiveErdModel(null);
            setMode('erd');
          }}
          onStartLearningPath={(pathId, taskId, dbId) => {
            if (dbId !== activeDatabaseId) {
              handleSelectDatabase(dbId);
            }
            setTaskLaunchTarget({ pathId, taskId });
            setMode('tasks');
          }}
          onResetPathProgress={(taskIds) => {
            const next = resetPathProgress(taskIds);
            setCompletedIds(next);
            showToast(
              localizeText(
                language,
                'Lernpfad-Fortschritt zurückgesetzt.',
                'Learning path progress reset.'
              )
            );
          }}
        />
      ) : mode === 'erd' ? (
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
          <ErdDesigner
            language={language}
            onCreateDatabase={handleCreateDatabaseFromErd}
            onBack={() => setMode('hub')}
            activeModel={activeErdModel}
            onSavedModelsChange={() => setSavedErdModels(listSavedErdModels())}
          />
        </div>
      ) : (
        /* Editor workspace: schema | editor + results | cheat sheet */
        <div className="flex flex-col flex-1 min-h-0">
          <EditorToolbar
            language={language}
            presets={DATABASE_PRESETS}
            activeDatabaseId={activeDatabaseId}
            customFileName={customFileName}
            activeProjectId={activeProjectId}
            activeProjectName={activeProject?.name ?? null}
            savedProjects={savedProjects}
            hasSelection={cursor.selected > 0}
            canRun={isEngineReady}
            schemaOpen={schemaOpen}
            resultsOpen={resultsOpen}
            helpOpen={helpOpen}
            onRun={runFromEditor}
            onSelectDatabase={handleSelectDatabase}
            onSelectProject={(projectId) => {
              const project = savedProjects.find((p) => p.id === projectId);
              if (project) handleOpenSavedProject(project);
            }}
            onResetDatabase={handleResetDatabase}
            onSaveAsProject={(name) => void handleSaveCurrentAsProject(name)}
            onRenameProject={(id, name) => void handleRenameProject(id, name)}
            onToggleSchema={() => setSchemaOpen((open) => !open)}
            onToggleResults={() => setResultsOpen((open) => !open)}
            onToggleHelp={() => setHelpOpen((open) => !open)}
          />

          <div className="flex flex-1 min-h-0 overflow-hidden">
            {schemaOpen && (
              <>
                <div style={{ width: schemaWidth }} className="shrink-0 hidden md:block h-full overflow-hidden">
                  <SchemaExplorer
                    schema={schema}
                    language={language}
                    onInsertText={handleInsertText}
                    onPreviewTable={handlePreviewTable}
                  />
                </div>
                <ResizeHandle
                  orientation="vertical"
                  label={localizeText(language, 'Schemabreite ändern', 'Resize schema')}
                  onResize={(delta) => setSchemaWidth((w) => Math.min(480, Math.max(200, w + delta)))}
                  className="hidden md:block"
                />
              </>
            )}

            <main ref={mainRef} className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
              {mode === 'tasks' && (
                <div className="shrink-0 max-h-[50%] overflow-y-auto">
                  <TaskTrainer
                    databaseId={activeDatabaseId}
                    language={language}
                    onGradeTask={handleGradeTask}
                    onLoadSqlIntoEditor={(sql) => {
                      patchActiveTab(sql, true);
                      editorHandleRef.current?.focus();
                    }}
                    onSelectDatabase={handleSelectDatabase}
                    completedIds={completedIds}
                    onCompletedIdsChange={setCompletedIds}
                    initialPathId={taskLaunchTarget.pathId}
                    initialTaskId={taskLaunchTarget.taskId}
                  />
                </div>
              )}

              <QueryTabs
                language={language}
                tabs={workspace.tabs}
                activeId={activeTab.id}
                onSelect={(id) => updateWorkspace((current) => ({ ...current, activeId: id }))}
                onAdd={addTab}
                onClose={(id) =>
                  updateWorkspace((current) => closeTab(current, id, createTab(`${tabBaseTitle} 1`)))
                }
                onRename={(id, title) =>
                  updateWorkspace((current) => ({
                    ...current,
                    tabs: current.tabs.map((tab) => (tab.id === id ? { ...tab, title } : tab)),
                  }))
                }
              />

              <div className="flex-1 min-h-[120px] overflow-hidden">
                <SqlEditor
                  key={activeTab.id}
                  value={sqlCode}
                  onChange={handleSqlChange}
                  onExecute={(selection) => handleExecute(selection)}
                  onCursorChange={setCursor}
                  schema={schema}
                  dialect={dialect}
                  theme={theme}
                  language={language}
                  editorRef={editorHandleRef}
                />
              </div>

              {resultsOpen && (
                <>
                  <ResizeHandle
                    orientation="horizontal"
                    label={localizeText(language, 'Ergebnishöhe ändern', 'Resize results')}
                    onResize={(delta) =>
                      setResultsHeight((h) => {
                        const max = (mainRef.current?.clientHeight || 800) - 180;
                        return Math.max(120, Math.min(max, Math.min(max, h) - delta));
                      })
                    }
                  />
                  <div style={{ height: resultsHeight }} className="min-h-[120px] max-h-[75%] shrink overflow-hidden">
                    <ResultTable
                      results={results}
                      error={error}
                      history={history}
                      language={language}
                      onSelectHistory={(sql) => {
                        patchActiveTab(sql, true);
                        editorHandleRef.current?.focus();
                      }}
                      onClearHistory={() => setHistory([])}
                      onExportCsv={(res) => exportToCsv(res)}
                      onCapturePng={async (res) => {
                        const outcome = await captureResultPng(res);
                        if (outcome === 'download') {
                          showToast(localizeText(language, 'PNG heruntergeladen.', 'PNG downloaded.'));
                        }
                      }}
                    />
                  </div>
                </>
              )}
            </main>

            <div className="hidden lg:flex h-full">
              <CheatSheetSidebar
                language={language}
                onInsertText={handleInsertText}
                collapsed={!helpOpen}
                onCollapsedChange={(collapsed) => setHelpOpen(!collapsed)}
              />
            </div>
          </div>
        </div>
      )}

      <StatusBar
        language={language}
        left={statusLeft}
        right={statusRight}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenWebsite={!inTauri && onNavigate ? () => onNavigate('/') : undefined}
      />

      {toast && <Toast language={language} toast={toast} onClose={closeToast} />}
      {showPalette && (
        <CommandPalette language={language} commands={buildCommands()} onClose={() => setShowPalette(false)} />
      )}
      {showShortcuts && <ShortcutHelp language={language} onClose={closeShortcuts} />}

      <ImpressumModal
        isOpen={showImpressum}
        onClose={() => setShowImpressum(false)}
        language={language}
      />
    </div>
  );
};
