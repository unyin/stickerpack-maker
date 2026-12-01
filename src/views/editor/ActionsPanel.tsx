// The Actions tab's content (S10, SPM-50): the read-only history listbox and
// its note. The list itself is ActionsList; this adds what needs the
// controller: the model from the session's trails and the tab-show reveal.
import { useLayoutEffect, useRef } from "react";
import { editorController as controller, type RightTab } from "../../editor/app/editor-controller";
import { actionList, revealCurrentAction } from "../../editor/view/actions-list";
import { ActionsList } from "./ActionsList";

export function ActionsPanel({ rightTab }: { rightTab: RightTab }) {
  const list = useRef<HTMLOListElement>(null);
  // The reveal on tab show: a render reveals too (ActionsList), but a switch to
  // this tab is its own trigger, so any route that lands on Actions finds the
  // present row. No counter: it keys on the shown tab (owner, 2026-11-25).
  // Mirrors the old afterShow hook on purpose; a no-op when ActionsList's every-render effect already revealed.
  useLayoutEffect(() => {
    if (list.current) revealCurrentAction(list.current);
  }, [rightTab]);
  const current = controller.session;
  const model = current ? actionList(current.actionTrail(), current.selectionTrail()) : null;
  return (
    <>
      <div className="editor-listbox editor-actions-box">
        <ActionsList model={model} listRef={list} />
      </div>
      <p className="editor-note muted">Read-only for now: jumping to an earlier step is planned.</p>
    </>
  );
}
