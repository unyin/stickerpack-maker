// Wheel delta units, shared by the Editor canvas and the tooltip wheel forwarder.

/** Pixels one line of a line-mode wheel delta stands for when panning. */
const LINE_PX = 16;
/** Pixels one page of a page-mode wheel delta stands for when panning. */
const PAGE_PX = 400;

/** A wheel event's deltas as pan pixels, whatever its delta mode (0 pixels, 1 lines, 2 pages). */
export function panDelta(e: { readonly deltaX: number; readonly deltaY: number; readonly deltaMode: number }): { x: number; y: number } {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1;
  return { x: e.deltaX * unit, y: e.deltaY * unit };
}
