// The Actions tab's history list as JSX (S10, SPM-50): the port of
// `renderActionList()` (src/editor/view/actions-list.ts at 11bacb6). Pure over
// an ActionListModel: it imports the model module and React only, never the
// controller, so a test can render it with no stage/Konva/Tauri graph.
// Rows stay read-only: nothing here is interactive.
import { useLayoutEffect, type ReactNode, type RefObject } from "react";
import { ACTION_LIST_ROWS, revealCurrentAction, type ActionListModel, type ActionRow } from "../../editor/view/actions-list";

/** One document row (a Select row owns its nested steps). */
function Row({ row, children }: { row: ActionRow; children?: ReactNode }) {
  return row.current ? (
    <li className="is-current" aria-current="step">
      {row.text}
      <span className="editor-actions-badge">current</span>
      {children}
    </li>
  ) : (
    <li>
      {row.text}
      {children}
    </li>
  );
}

/** `model` is null with no session: the list is empty, as today's cleared one. */
export function ActionsList({ model, listRef }: { model: ActionListModel | null; listRef: RefObject<HTMLOListElement | null> }) {
  // The terminal-tail reveal: on EVERY render, with no dependency filter (while
  // the tab is hidden its zero-size rects make it a no-op; the panel's own
  // tab-show effect reveals again when the tab is shown).
  useLayoutEffect(() => {
    if (listRef.current) revealCurrentAction(listRef.current);
  });
  // Nested steps go under the last Select row; the model always places one first.
  const entries: { row: ActionRow; subs: ActionRow[] }[] = [];
  for (const row of model?.rows ?? []) {
    if (row.select) entries.push({ row, subs: [] });
    else if (row.nested) entries.at(-1)?.subs.push(row);
    else entries.push({ row, subs: [] });
  }
  // Top up to ACTION_LIST_ROWS: the nested steps count as lines too, since
  // they are what the user sees.
  const lines = model ? model.rows.length + (model.empty ? 1 : 0) : ACTION_LIST_ROWS;
  const fills: number[] = [];
  for (let i = lines; i < ACTION_LIST_ROWS; i++) fills.push(i);
  return (
    <ol className="editor-actions-list" aria-label="Action history" ref={listRef}>
      {entries.map(({ row, subs }, i) => (
        <Row key={i} row={row}>
          {row.select && (
            <ol className="editor-actions-sub">
              {subs.map((sub, j) => (
                <Row key={j} row={sub} />
              ))}
            </ol>
          )}
        </Row>
      ))}
      {model?.empty && <li className="editor-actions-empty muted">No actions yet.</li>}
      {fills.map((i) => (
        <li key={i} className="editor-actions-fill" aria-hidden="true" />
      ))}
    </ol>
  );
}
