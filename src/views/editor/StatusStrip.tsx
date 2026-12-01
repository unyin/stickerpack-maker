// The Editor's bottom status strip (S09, SPM-49; SPEC §6 Layout, owner
// 2026-11-25): the live readout on the left; zoom, Reset view and the
// unsaved-changes dot on the right, in that order. Placement only: every
// behaviour is today's. The zoom label has its own store channel (the
// controller's view subscription), so pan and zoom frames re-render only it.
import { memo, useSyncExternalStore } from "react";
import { editorController as controller } from "../../editor/app/editor-controller";
import { readoutStatus } from "../../editor/model/constraints";

const subscribe = (listener: () => void): (() => void) => controller.subscribe(listener);
const snapshot = (): number => controller.version;
const subscribeView = (listener: () => void): (() => void) => controller.subscribeView(listener);
const zoomSnapshot = (): number => controller.zoom;

/** The zoom label: re-rendered by the stage's pan/zoom frames alone. */
function ZoomLabel() {
  const zoom = useSyncExternalStore(subscribeView, zoomSnapshot, zoomSnapshot);
  return <span className="editor-zoom muted">{`${Math.round(zoom * 100)}%`}</span>;
}

export const StatusStrip = memo(function StatusStrip() {
  useSyncExternalStore(subscribe, snapshot, snapshot);

  const session = controller.session;
  // Live readout of the canvas against the constraint set (SPEC §6).
  const status = session ? readoutStatus(session.doc, controller.constraints) : null;

  return (
    <div className="editor-status" hidden={session === null}>
      <span className={status && !status.ok ? "editor-readout off" : "editor-readout"} aria-live="polite">
        {status?.text ?? ""}
      </span>
      <span className="editor-status-right" role="group" aria-label="View status">
        <ZoomLabel />
        <button
          className="secondary"
          disabled={controller.busy}
          title="Reset view — Zoom and centre the canvas in view (changes the view only)"
          onClick={() => controller.stage?.fit()}
        >
          Reset view
        </button>
        <span className="editor-dirty" hidden={!(session?.isDirty ?? false)}>
          ● Unsaved changes
        </span>
      </span>
    </div>
  );
});
