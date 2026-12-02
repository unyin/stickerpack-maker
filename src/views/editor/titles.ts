// The §2 title contract's two helpers, shared by the Editor's React panels
// and the still-el() code in src/views/editor.ts.
import { shortcutLabel, type ShortcutAction } from "../../editor/model/shortcuts";

/**
 * A control's title under the §2 contract: the name stem always stays and a
 * blocker reason replaces the description; `idle` (the enabled title) shows
 * when there is none.
 */
export const blockedTitle = (name: string, reason: string | null, idle: string): string =>
  reason !== null ? `${name} — ${reason}` : idle;

/** Tooltips follow the §2 contract: Name (Shortcut) — one-line description (SPEC §6 Layout). */
export const toolTitle = (name: string, action: ShortcutAction, description: string): string => {
  const key = shortcutLabel(action);
  return key ? `${name} (${key}) — ${description}` : `${name} — ${description}`;
};
