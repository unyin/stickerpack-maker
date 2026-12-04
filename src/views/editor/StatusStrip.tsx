// The Editor's bottom status strip (S09, SPM-49; SPEC §6 Layout, owner
// 2026-11-25): the live readout on the left; zoom, Reset view and the
// unsaved-changes dot on the right, in that order. Placement only: every
// behaviour is today's. The zoom label has its own store channel (the
// controller's view subscription), so pan and zoom frames re-render only it.
// SPM-56: Reset view is a shadcn Button and the off readout takes the shared
// danger tone (SPEC §2); the strip's own layout stays in editor.css.
import { memo } from "react";
import { Button } from "../../components/ui/button";
import { editorController as controller } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { readoutStatus } from "../../editor/model/constraints";
import { useControllerVersion, useControllerZoom } from "./store";

/** The zoom label: re-rendered by the stage's pan/zoom frames alone. */
function ZoomLabel() {
  const zoom = useControllerZoom();
  return <span className="editor-zoom muted">{`${Math.round(zoom * 100)}%`}</span>;
}

export const StatusStrip = memo(function StatusStrip() {
  useControllerVersion();

  const session = controller.session;
  // Live readout of the canvas against the constraint set (SPEC §6).
  const status = session ? readoutStatus(session.doc, controller.constraints) : null;

  return (
    <div className="editor-status" hidden={session === null}>
      <span className={status && !status.ok ? "editor-readout tone-danger tone-text" : "editor-readout"} aria-live="polite">
        {status?.text ?? ""}
      </span>
      <span className="editor-status-right" role="group" aria-label="View status">
        <ZoomLabel />
        <Tip text="Reset view — Zoom and centre the canvas in view (changes the view only)">
          <Button variant="outline" size="sm" disabled={controller.busy} onClick={() => controller.stage?.fit()}>
            Reset view
          </Button>
        </Tip>
        <span className="editor-dirty" hidden={!(session?.isDirty ?? false)}>
          ● Unsaved changes
        </span>
      </span>
    </div>
  );
});
