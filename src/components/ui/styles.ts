/** Shared control styles of the desktop shell. */
const focus = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

export const buttonPrimary = `inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors cursor-pointer ${focus}`;

export const buttonSecondary = `inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer ${focus}`;

export const buttonGhost = `inline-flex items-center justify-center gap-1.5 h-7 min-w-7 px-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer ${focus}`;

export const buttonDanger = `inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer ${focus}`;

export const buttonActive = 'bg-blue-50 dark:bg-blue-950/60 text-blue-700! dark:text-blue-300!';

export const textInput =
  'h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30';

export const kbd =
  'inline-flex items-center h-4 px-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[10px] text-slate-500 dark:text-slate-400';
