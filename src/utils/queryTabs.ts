export interface QueryTab {
  id: string;
  title: string;
  sql: string;
  /** Changed since it was last saved to or opened from a file. */
  dirty?: boolean;
}

export interface TabWorkspace {
  /** Saved database project the tabs belong to, or null for the shared scratch workspace. */
  owner: string | null;
  tabs: QueryTab[];
  activeId: string;
}

export const SCRATCH_TABS_STORAGE_KEY = 'sql_trainer_query_tabs_v1';

let memoryScratch: TabWorkspace | null = null;

export function createTab(title: string, sql = ''): QueryTab {
  const id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return { id, title, sql };
}

/** First free "<base> N" title. */
export function nextTabTitle(tabs: QueryTab[], base: string): string {
  const used = new Set(tabs.map((tab) => tab.title));
  let n = 1;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** A tab holding nothing but whitespace and comments can be reused. */
export function isBlankSql(sql: string): boolean {
  return sql.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, '').trim() === '';
}

export function createWorkspace(
  owner: string | null,
  tabs: unknown,
  activeId: string | undefined,
  fallback: QueryTab
): TabWorkspace {
  const valid = Array.isArray(tabs)
    ? tabs.filter(
        (tab): tab is QueryTab =>
          typeof tab === 'object' &&
          tab !== null &&
          typeof tab.id === 'string' &&
          typeof tab.title === 'string' &&
          typeof tab.sql === 'string'
      )
    : [];
  const list = valid.length > 0 ? valid.map((tab) => ({ ...tab })) : [fallback];
  const active = list.some((tab) => tab.id === activeId) ? activeId! : list[0].id;
  return { owner, tabs: list, activeId: active };
}

export function loadScratchWorkspace(fallback: QueryTab): TabWorkspace {
  try {
    const raw = localStorage.getItem(SCRATCH_TABS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return createWorkspace(null, parsed?.tabs, parsed?.activeId, fallback);
    }
  } catch {
    // Storage unavailable or corrupt
  }
  return memoryScratch ?? createWorkspace(null, [], undefined, fallback);
}

export function saveScratchWorkspace(workspace: TabWorkspace): void {
  memoryScratch = { ...workspace, owner: null };
  try {
    localStorage.setItem(
      SCRATCH_TABS_STORAGE_KEY,
      JSON.stringify({ tabs: workspace.tabs, activeId: workspace.activeId })
    );
  } catch {
    // Keep the in-memory copy only
  }
}

/** Removes a tab; the last remaining tab is replaced by `fallback`. */
export function closeTab(workspace: TabWorkspace, id: string, fallback: QueryTab): TabWorkspace {
  const index = workspace.tabs.findIndex((tab) => tab.id === id);
  if (index === -1) return workspace;
  const rest = workspace.tabs.filter((tab) => tab.id !== id);
  const tabs = rest.length > 0 ? rest : [fallback];
  const activeId =
    workspace.activeId === id ? tabs[Math.min(index, tabs.length - 1)].id : workspace.activeId;
  return { ...workspace, tabs, activeId };
}

/** Puts a script into the active tab if that is blank, otherwise into a new tab. */
export function openInTab(workspace: TabWorkspace, title: string, sql: string): TabWorkspace {
  const active = workspace.tabs.find((tab) => tab.id === workspace.activeId);
  if (active && isBlankSql(active.sql)) {
    return {
      ...workspace,
      tabs: workspace.tabs.map((tab) =>
        tab.id === active.id ? { ...tab, title, sql, dirty: false } : tab
      ),
    };
  }
  const tab = createTab(title, sql);
  return { ...workspace, tabs: [...workspace.tabs, tab], activeId: tab.id };
}
