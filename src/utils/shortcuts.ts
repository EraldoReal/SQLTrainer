export const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Display form of a shortcut such as `mod+K`, following the platform convention. */
export function formatShortcut(shortcut: string): string {
  const parts = shortcut.split('+').map((part) => {
    if (part === 'mod') return isMac ? '⌘' : 'Ctrl';
    if (part === 'alt') return isMac ? '⌥' : 'Alt';
    if (part === 'enter') return isMac ? '↵' : 'Enter';
    return part;
  });
  return parts.join(isMac ? '' : '+');
}

/** ⌘ on macOS, Ctrl elsewhere; keeps the editor's Ctrl bindings on macOS intact. */
export function hasModKey(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac ? e.metaKey : e.ctrlKey;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    Boolean(target.closest('input, textarea, select, .cm-editor'))
  );
}
