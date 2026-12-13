/** Pointer travel (px) before a press on a preview becomes a drag. */
export const DRAG_THRESHOLD = 4;

/**
 * Press and move on `cell` starts a native file drag (`start`), once the
 * mouse has travelled DRAG_THRESHOLD px, so a plain click does nothing. The
 * webview's own HTML5 drag of the image is suppressed: the OS drag replaces it.
 *
 * The gesture runs on mouse events, not pointer events: AppKit's drag session
 * swallows the mouse-up, so WKWebView still counts the button as down and its
 * next press arrives as a `pointermove`, never a `pointerdown`. A `mousedown`
 * always arrives. Moves and the release are followed on `win` for the length
 * of the press (the mouse may outrun the 56px cell). `preventDefault` on the
 * press keeps WebKit from selecting or starting its own drag.
 *
 * Returns the teardown: it removes every listener, a press in flight included.
 */
export function makeDragHandle(cell: HTMLElement, start: () => Promise<unknown>, win: Window = window): () => void {
  let origin: { x: number; y: number } | null = null;
  const end = () => {
    origin = null;
    win.removeEventListener("mousemove", onMove);
    win.removeEventListener("mouseup", end);
  };
  const onMove = (e: MouseEvent) => {
    if (!origin) return;
    if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < DRAG_THRESHOLD) return;
    end();
    void start();
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // preventDefault also stops WebKit blurring a focused field, which would
    // delay its change-on-blur save: blur it by hand, as an unprevented press did.
    const doc = cell.ownerDocument;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body) active.blur();
    end(); // a press left over by a lost mouse-up
    origin = { x: e.clientX, y: e.clientY };
    win.addEventListener("mousemove", onMove);
    win.addEventListener("mouseup", end);
  };
  const onDragStart = (e: Event) => e.preventDefault();
  cell.addEventListener("dragstart", onDragStart);
  cell.addEventListener("mousedown", onDown);
  return () => {
    end();
    cell.removeEventListener("dragstart", onDragStart);
    cell.removeEventListener("mousedown", onDown);
  };
}
