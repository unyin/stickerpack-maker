// Checklist "Canvas, shortcuts, drag and drop" (items 1-4, 6, 7, 9).
// Item numbers refer to tests/e2e/CHECKLIST.md.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { ACTIVE_TAB } from "./harness";

const MID_STROKE =
  "Save is blocked: an Erase, Restore or Warp operation is still in progress. Finish the operation first, then save.";

/**
 * Draw a freehand lasso through `pts` with the real mouse. By default it releases on the LAST point, so the loop
 * stays open (the close under test is then the one the next key press performs); `returnToStart` adds a final move
 * back to the press point, so the release on the start point closes it. `altAtRelease` presses Alt only
 * immediately before the release (SPEC §6: a lasso reads its Shift/Alt from the event that closes it, so Alt held
 * from the press would not prove that timing).
 */
async function lassoDraw(e: Ed, pts: [number, number][], o: { returnToStart?: boolean; altAtRelease?: boolean } = {}): Promise<void> {
  const m = e.page.mouse;
  const start = await e.toClient(...pts[0]);
  await m.move(start.x, start.y);
  await m.down();
  for (const p of o.returnToStart ? [...pts.slice(1), pts[0]] : pts.slice(1)) {
    const c = await e.toClient(...p);
    await m.move(c.x, c.y, { steps: 6 });
  }
  if (o.altAtRelease) await e.page.keyboard.down("Alt");
  await m.up();
  if (o.altAtRelease) await e.page.keyboard.up("Alt");
  await e.idle();
}

/** A closed triangle in document px, drawn as a freehand lasso loop. */
async function lassoTriangle(e: Ed): Promise<void> {
  await lassoDraw(
    e,
    [
      [200, 200],
      [320, 210],
      [260, 320],
    ],
    { returnToStart: true },
  );
  await e.page.keyboard.press("Enter");
  await e.settle(200);
}

/** A composed selection: the kind alone is asserted first, so a failure names what the selection really was. */
function composed(s: Selection | null, why: string): Extract<Selection, { kind: "compose" }> {
  expect(s?.kind, why).toBe("compose");
  if (s?.kind !== "compose") throw new Error(why);
  return s;
}

/**
 * The raster layer's pixels in a square around a document point (mapped through the layer's transform, clamped to
 * the layer): a before/after compare of the real raster, not of a label.
 */
async function areaAround(e: Ed, docX: number, docY: number, half: number): Promise<number[]> {
  return e.page.evaluate(
    ([dx, dy, h]) => {
      const l = (globalThis as any).__spmController.session.doc.layers[0];
      const { width, height, pixels } = l.image;
      const cx = Math.round(dx - l.transform.x);
      const cy = Math.round(dy - l.transform.y);
      const out: number[] = [];
      for (let y = Math.max(0, cy - h); y < Math.min(height, cy + h); y++) {
        for (let x = Math.max(0, cx - h); x < Math.min(width, cx + h); x++) {
          const o = (y * width + x) * 4;
          out.push(pixels[o], pixels[o + 1], pixels[o + 2], pixels[o + 3]);
        }
      }
      return out;
    },
    [docX, docY, half] as const,
  );
}

/** How many channel values differ between two reads of the same area. */
function differing(a: number[], b: number[]): number {
  expect(b.length, "both reads cover the same area").toBe(a.length);
  return a.reduce((n, v, i) => n + (v === b[i] ? 0 : 1), 0);
}

type WandFill = {
  kind: "wand";
  op: "add" | "subtract";
  /** The mask's box in the target layer's own pixel grid. */
  box: { x: number; y: number; width: number; height: number };
  /** How many of the mask's pixels carry coverage. */
  covered: number;
  /** Coverage 5 px inside the mask's top-left and 5 px inside its bottom-right corner. */
  samples: number[];
};
type Polygon = { kind: "poly"; op: "add" | "subtract"; shape?: string; points: number[][] };
type Selection =
  | { kind: "rect" | "lasso"; points: number[][] }
  | { kind: "compose"; contributions: (WandFill | Polygon)[]; outlines: number };

/**
 * The drawn selection as the view holds it — the cut mask the labels alone cannot show: a plain draw's polygon,
 * or a composed selection's contributions (a wand fill's mask box, its covered pixel count and two coverage
 * samples) and the number of its merged outline loops.
 */
async function selection(e: Ed): Promise<Selection | null> {
  return e.page.evaluate(() => {
    const region = (globalThis as any).__spmController.session.region;
    if (!region) return null;
    if (region.kind !== "compose") return { kind: region.kind, points: region.points.map((p: any) => [p.x, p.y]) };
    return {
      kind: "compose",
      contributions: region.contributions.map((c: any) => {
        if (c.kind === "poly") return { kind: "poly", op: c.op, shape: c.shape, points: c.points.map((p: any) => [p.x, p.y]) };
        const { x, y, width, height, coverage } = c.mask;
        let covered = 0;
        for (const v of coverage) if (v > 0) covered++;
        const at = (px: number, py: number) => (px < 0 || py < 0 || px >= width || py >= height ? -1 : coverage[py * width + px]);
        return { kind: "wand", op: c.op, box: { x, y, width, height }, covered, samples: [at(5, 5), at(width - 5, height - 5)] };
      }),
      outlines: region.outlines.length,
    };
  });
}

/** The bounding box of a polygon in document pixels. */
function bounds(points: number[][]): { x: number; y: number; width: number; height: number } {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** Expect `actual` within `slack` of `expected` (pointer positions land a fraction of a pixel out). */
function near(actual: number, expected: number, slack = 1): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(slack);
}

/**
 * Client coordinates of a transformer handle, read from Konva's own layout: the same kind of mouse-position
 * read as `toClient`, so a real drag lands on the handle wherever the view puts it.
 */
async function handlePoint(e: Ed, name: "bottom-right" | "rotater"): Promise<{ x: number; y: number }> {
  const p = await e.page.evaluate((n) => {
    const anchor = (globalThis as any).__spmController.stage.transformer.findOne(`.${n}`);
    return anchor ? { x: anchor.getAbsolutePosition().x, y: anchor.getAbsolutePosition().y } : null;
  }, name);
  if (!p) throw new Error(`there is no ${name} handle on the canvas`);
  const r = await e.canvasRect();
  return { x: r.x + p.x, y: r.y + p.y };
}

/** Drag a handle to a client point, holding `mods` from the press through the release. */
async function dragHandle(e: Ed, name: "bottom-right" | "rotater", to: { x: number; y: number }, mods: { alt?: boolean; shift?: boolean } = {}): Promise<void> {
  const from = await handlePoint(e, name);
  if (mods.alt) await e.page.keyboard.down("Alt");
  if (mods.shift) await e.page.keyboard.down("Shift");
  await e.page.mouse.move(from.x, from.y);
  await e.page.mouse.down();
  await e.page.mouse.move(to.x, to.y, { steps: 8 });
  await e.page.mouse.up();
  if (mods.shift) await e.page.keyboard.up("Shift");
  if (mods.alt) await e.page.keyboard.up("Alt");
  await e.settle(250);
}

e2e("[#1] every tool gesture is usable and undoable: Move, Rectangle, Lasso, Wand (+Shift, +Alt), Warp, Erase, Restore", async (e) => {
  await e.openImage(FIX.photo);
  const trail = async () => e.actions();
  expect(await trail()).toEqual(["Opened image"]);

  // Move: drag the layer.
  await e.dragDoc([256, 256], [300, 280]);
  expect(await trail()).toEqual(["Opened image", "Move layer"]);

  // Rectangle: a region step (selection steps nest under a Select row) AND the polygon it drew.
  await e.tool("Rectangle").click();
  await e.dragDoc([200, 200], [300, 300]);
  expect((await trail()).slice(-2)).toEqual(["Select", "+ rectangle region"]);
  const rect = await selection(e);
  expect(rect?.kind, "the Rectangle stored a polygon").toBe("rect");
  if (rect?.kind !== "rect") throw new Error("the Rectangle drew no polygon");
  const rectBox = bounds(rect.points);
  near(rectBox.x, 200);
  near(rectBox.y, 200);
  near(rectBox.width, 100);
  near(rectBox.height, 100);

  // Lasso: its triangle is the selection, and Ctrl+Z (before any Esc) steps the selection back.
  await e.tool("Lasso").click();
  await lassoTriangle(e);
  expect((await trail()).at(-1)).toMatch(/lasso region/);
  const lasso = await selection(e);
  expect(lasso?.kind, "the Lasso stored a polygon").toBe("lasso");
  if (lasso?.kind !== "lasso") throw new Error("the Lasso drew no polygon");
  const triangle = bounds(lasso.points);
  near(triangle.x, 200);
  near(triangle.y, 200);
  near(triangle.width, 120);
  near(triangle.height, 120);
  // The lasso replaced the rectangle, so its undo step is the earlier rectangle itself, not an empty selection.
  expect((await trail()).slice(-3), "both draws are steps of the one Select row").toEqual(["Select", "+ rectangle region", "+ lasso region"]);
  const documentRows = (await trail()).slice(0, -3);
  await e.page.keyboard.press("ControlOrMeta+z");
  expect(await selection(e), "Ctrl+Z steps the selection back to the earlier rectangle before Esc can clear it").toEqual(rect);
  await e.page.keyboard.press("ControlOrMeta+y");
  expect(await selection(e), "Ctrl+Y brings the drawn lasso back, point for point").toEqual(lasso);
  await e.page.keyboard.press("Escape");
  expect(await selection(e), "Esc clears the selection").toBeNull();
  expect(await e.until(trail, (t) => t.join("|") === documentRows.join("|")), "and its whole trail: the Select row and its steps leave the Actions list").toEqual(documentRows);

  // Wand: plain click, Shift-click adds a second region, Alt-click subtracts the first. The assertions read the
  // FLAGS the merges produce (each fill's mask box, its covered pixel count and two coverage samples), which is
  // what Cut and Delete use; the labels alone cannot tell a right mask from a wrong one.
  await e.tool("Wand").click();
  const before = (await trail()).length;
  await e.clickDoc(200, 200); // the red quadrant (top-left of the layer's grid, moved by the drag)
  const red = composed(await selection(e), "the wand click selected nothing");
  expect(red.contributions).toHaveLength(1);
  expect(red.contributions[0], "the click fills the red quadrant in the layer's own grid").toMatchObject({
    kind: "wand",
    op: "add",
    box: { x: 0, y: 0, width: 150, height: 100 },
  });
  const redFill = red.contributions[0] as WandFill;
  expect(redFill.samples, "5 px inside the mask's top-left is covered, 5 px inside its bottom-right (the black dot's edge) is not").toEqual([255, 0]);
  expect(redFill.covered, "the fill covers the quadrant less the black dot").toBeGreaterThan(13000);
  expect(redFill.covered).toBeLessThan(14500);

  await e.clickDoc(380, 300, { shift: true }); // yellow quadrant
  const both = composed(await selection(e), "the shift-click lost the selection");
  expect(both.contributions.map((c) => c.op)).toEqual(["add", "add"]);
  expect(both.contributions[1], "the second fill is the yellow quadrant").toMatchObject({
    kind: "wand",
    box: { x: 150, y: 100, width: 150, height: 100 },
  });
  expect((both.contributions[1] as WandFill).samples).toEqual([0, 255]);
  expect(both.outlines, "two disjoint quadrants outline twice").toBe(2);
  const wand = (await trail()).slice(before);
  expect(wand.filter((r) => r === "+ wand region").length).toBe(2);

  await e.clickDoc(200, 200, { alt: true }); // subtract the red one again
  const subtracted = composed(await selection(e), "the alt-click lost the selection");
  expect(subtracted.contributions.map((c) => c.op)).toEqual(["add", "add", "subtract"]);
  expect(subtracted.outlines, "subtracting the red quadrant leaves the yellow one's single outline").toBe(1);
  const withSubtract = await trail();
  expect(withSubtract.some((r) => r === "− wand region"), "the subtract is its own step").toBe(true);
  // The selection's own trail steps back WITHOUT Esc dropping it first: each click is one step.
  await e.page.keyboard.press("ControlOrMeta+z");
  const restored = composed(await selection(e), "Ctrl+Z restores the two-quadrant selection");
  expect(restored.contributions.map((c) => c.op), "the subtract is gone").toEqual(["add", "add"]);
  expect(restored.outlines).toBe(2);
  await e.page.keyboard.press("ControlOrMeta+z");
  const firstClick = composed(await selection(e), "the second undo lost the selection");
  expect(firstClick.contributions, "the second undo leaves the first click's quadrant alone").toHaveLength(1);
  expect(firstClick.outlines).toBe(1);
  await e.page.keyboard.press("Escape");
  expect(await selection(e), "Esc then clears the selection and its trail").toBeNull();

  // Paint tools.
  await e.toolTab("Paint");
  // the layer was moved by the first drag: map a document point to the layer's own pixel
  const layerPixel = async (docX: number, docY: number) => {
    const t = (await e.sessionDoc()).layers[0].transform;
    return e.pixel(0, Math.round(docX - t.x), Math.round(docY - t.y));
  };
  expect((await layerPixel(230, 245))[3]).toBe(255);
  await e.tool("Erase").click();
  await e.dragDoc([200, 230], [260, 260]);
  expect((await trail()).at(-1)).toBe("Erase");
  expect((await layerPixel(230, 245))[3], "Erase made the stroke transparent").toBe(0);
  await e.tool("Restore").click();
  await e.dragDoc([200, 230], [260, 260]);
  expect((await trail()).at(-1)).toBe("Restore");
  expect((await layerPixel(230, 245))[3], "Restore brought it back").toBe(255);
  await e.tool("Warp").click();
  // The bulge is centred on doc (256,256) and reaches ~48 doc px; the layer's black dot (radius 40 about the layer's
  // centre) has its edge within that reach, so the real raster must change there. Compare pixels, not the label.
  const preWarp = await areaAround(e, 256, 256, 60);
  await e.dragDoc([256, 256], [290, 290]);
  expect((await trail()).at(-1)).toBe("Warp");
  const warped = await areaAround(e, 256, 256, 60);
  expect(differing(preWarp, warped), "Warp changed the raster around its centre").toBeGreaterThan(0);
  await e.page.keyboard.press("ControlOrMeta+z");
  expect(differing(preWarp, await areaAround(e, 256, 256, 60)), "Ctrl+Z restores the pre-Warp pixels exactly").toBe(0);
  await e.page.keyboard.press("ControlOrMeta+y");
  expect(differing(warped, await areaAround(e, 256, 256, 60)), "Ctrl+Y brings the warped pixels back").toBe(0);

  // Every one undoable: undo until the first step.
  let undone = 0;
  await e.page.keyboard.press("Escape");
  while (await e.undoEnabled()) {
    await e.btn("Undo").click();
    if (++undone > 40) throw new Error("undo never bottomed out");
  }
  expect(await e.currentAction()).toBe("Opened image");
  expect(await e.dirty()).toBe(false);
});

e2e("[#1b] lasso close modifiers: Shift+Enter adds the loop to the selection, Alt + release-on-start subtracts, and each close is one selection step", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Select");
  // A rectangle first, so both lasso closes have a selection to compose onto (SPEC §6: Shift and Alt compose
  // whatever is drawn onto whatever is already there, read from the event that closes the lasso).
  await e.tool("Rectangle").click();
  await e.dragDoc([200, 200], [300, 300]);
  const drawn = await selection(e);
  expect(drawn?.kind).toBe("rect");

  // Shift+Enter closes the loop as an ADD: two disjoint shapes, so the merged mask outlines twice.
  await e.tool("Lasso").click();
  await lassoDraw(e, [
    [320, 250],
    [400, 260],
    [360, 340],
  ]);
  await e.page.keyboard.down("Shift");
  await e.page.keyboard.press("Enter");
  await e.page.keyboard.up("Shift");
  await e.idle();
  const added = composed(await selection(e), "Shift+Enter composes onto the drawn rectangle");
  expect(added.contributions.map((c) => c.op), "the loop was added, not swapped in").toEqual(["add", "add"]);
  expect(added.contributions[1], "the added contribution is the lasso, named by its tool").toMatchObject({ kind: "poly", shape: "lasso" });
  expect(added.outlines, "two disjoint shapes outline twice").toBe(2);
  expect(await e.actions(), "the close is one more step under the one Select row, named for the lasso").toEqual([
    "Opened image",
    "Select",
    "+ rectangle region",
    "+ lasso region",
  ]);

  // Alt, pressed only just before a freehand release on the start point, closes it as a SUBTRACT: the rect gains a
  // hole, so its contour outlines twice and the first lasso once. Alt was up for the whole drag, so this proves the
  // modifier is read at the closing event.
  await lassoDraw(
    e,
    [
      [230, 230],
      [270, 240],
      [250, 280],
    ],
    { returnToStart: true, altAtRelease: true },
  );
  const cut = composed(await selection(e), "the Alt close lost the selection");
  expect(cut.contributions.map((c) => c.op), "the loop was subtracted, not added").toEqual(["add", "add", "subtract"]);
  expect(cut.outlines, "the rect's hole and the two shapes outline three times").toBe(3);
  expect(await e.actions(), "the Alt close is one more step, named for the subtraction").toEqual([
    "Opened image",
    "Select",
    "+ rectangle region",
    "+ lasso region",
    "− lasso region",
  ]);

  // Each close is one step of the selection's own trail; Esc only comes after they are stepped back.
  await e.page.keyboard.press("ControlOrMeta+z");
  const back = composed(await selection(e), "Ctrl+Z restores the added selection");
  expect(back.contributions.map((c) => c.op)).toEqual(["add", "add"]);
  expect(back.outlines).toBe(2);
  await e.page.keyboard.press("ControlOrMeta+z");
  expect((await selection(e))?.kind, "the second Ctrl+Z is back at the plain rectangle").toBe("rect");
  await e.page.keyboard.press("Escape");
  expect(await selection(e), "Esc clears what is left").toBeNull();
});

e2e("[#1c] a wand tolerance drag is ONE selection step: its refills amend it, so one Ctrl+Z restores the selection before the drag", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Select");
  await e.tool("Wand").click();
  expect(await selection(e)).toBeNull();
  const wandFills = async () => (await e.calls()).filter((c) => c === "editor_wand_select").length;
  const fillsBefore = await wandFills();
  // A press dragged up 100 screen px raises the tolerance well past two refill steps (0.5% per screen px), so the
  // layer is filled several times inside the one press.
  const seed = await e.toClient(200, 200);
  await e.page.mouse.move(seed.x, seed.y);
  await e.page.mouse.down();
  await e.page.mouse.move(seed.x + 6, seed.y - 100, { steps: 10 });
  await e.page.mouse.up();
  await e.idle();
  expect(await wandFills(), "the drag refilled the layer more than once").toBeGreaterThan(fillsBefore + 1);
  const trail = await e.actions();
  expect(trail.filter((r) => r === "+ wand region"), "every refill amended the press's one step").toHaveLength(1);
  const dragged = composed(await selection(e), "the drag selected nothing");
  expect(dragged.contributions).toHaveLength(1);
  // The press moved 100 screen px up from the default 20%: +0.5% per px lands the tolerance on exactly 70%, which
  // reaches well past the red quadrant. So the final mask is proved by value: it is the mask a plain click makes
  // at 70%, and it is wider than the 20% click's (the red quadrant, at most 14500 covered pixels).
  expect(await e.page.evaluate(() => (globalThis as any).__spmController.tolerance), "the drag set the tolerance").toBe(70);
  const draggedFill = dragged.contributions[0] as WandFill;
  expect(draggedFill.covered, "the 70% mask is wider than the red quadrant's").toBeGreaterThan(14500);
  // One step back: the selection that was there before the press, not an intermediate tolerance.
  await e.page.keyboard.press("ControlOrMeta+z");
  await e.settle(150);
  expect(await selection(e), "one Ctrl+Z undoes the whole drag, not one refill").toBeNull();
  const tolerance = e.field("Tolerance");
  await tolerance.fill("70");
  await tolerance.press("Enter");
  await e.clickDoc(200, 200);
  const clicked = composed(await selection(e), "the plain click at 70% selected nothing");
  expect(clicked.contributions[0], "the drag's last fill equals a plain click at its final tolerance").toEqual(draggedFill);
});

e2e("[#1d] layer handles: a corner drag keeps the aspect about the opposite corner, Alt resizes about the centre, Shift snaps the rotation to 15° steps", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.locator(".editor-layers-list li").first().click();
  const layer = async () => (await e.sessionDoc()).layers[0];
  const centre = (l: Awaited<ReturnType<typeof layer>>) => ({
    x: l.transform.x + (l.w * l.transform.scaleX) / 2,
    y: l.transform.y + (l.h * l.transform.scaleY) / 2,
  });

  // A plain corner drag: the opposite (top-left) corner stays put and the aspect is kept (SPEC §6).
  const start = await layer();
  const corner = await handlePoint(e, "bottom-right");
  await dragHandle(e, "bottom-right", { x: corner.x + 60, y: corner.y + 60 });
  const grown = await layer();
  expect(grown.transform.scaleX, "the drag grew the layer").toBeGreaterThan(start.transform.scaleX * 1.05);
  expect(grown.transform.scaleX, "the aspect is kept: both scales move together").toBeCloseTo(grown.transform.scaleY, 5);
  expect(grown.transform.x, "the opposite corner stays where it was").toBeCloseTo(start.transform.x, 3);
  expect(grown.transform.y).toBeCloseTo(start.transform.y, 3);

  // Alt + corner drag: the layer grows about its CENTRE instead.
  const beforeAlt = centre(grown);
  const corner2 = await handlePoint(e, "bottom-right");
  await dragHandle(e, "bottom-right", { x: corner2.x + 40, y: corner2.y + 40 }, { alt: true });
  const alt = await layer();
  expect(alt.transform.scaleX, "the Alt drag grew the layer").toBeGreaterThan(grown.transform.scaleX * 1.02);
  const afterAlt = centre(alt);
  near(afterAlt.x, beforeAlt.x, 1);
  near(afterAlt.y, beforeAlt.y, 1);

  // Shift + a rotation-handle drag: the rotation lands on a 15° step, not wherever the pointer was.
  const turn = await layer();
  const turnCentre = centre(turn);
  const rotateFrom = await handlePoint(e, "rotater");
  const grip = await e.toClient(turnCentre.x, turnCentre.y);
  const reach = Math.hypot(rotateFrom.x - grip.x, rotateFrom.y - grip.y);
  const target = { x: grip.x + reach * Math.cos((-70 * Math.PI) / 180), y: grip.y + reach * Math.sin((-70 * Math.PI) / 180) };
  await dragHandle(e, "rotater", target, { shift: true });
  const turned = await layer();
  // The pointer sits at 20° past upright; Shift pulls it to the 15° step (an unsnapped drag would read ~20).
  expect(turned.transform.rotation, "the Shift-dragged rotation sits on the 15° step nearest the pointer's 20°").toBeCloseTo(15, 6);
});

e2e("[#2] zoom/pan persists across an app-tab round trip; a newly opened image still fits", async (e) => {
  await e.openImage(FIX.photo);
  const fitted = await e.view();
  const c = await e.toClient(256, 256);
  await e.page.mouse.move(c.x, c.y);
  await e.page.mouse.wheel(0, -300);
  await e.settle(250);
  const zoomed = await e.view();
  expect(zoomed.scale).toBeGreaterThan(fitted.scale);
  // pan with the middle button
  await e.dragDoc([100, 100], [140, 120], { button: "middle" });
  const moved = await e.view();
  expect(moved.scale).toBeCloseTo(zoomed.scale, 5);
  expect(Math.abs(moved.x - zoomed.x) + Math.abs(moved.y - zoomed.y)).toBeGreaterThan(5);
  const label = await e.zoomText();

  await e.tab("Pack Manager");
  await e.tab("Editor");
  const back = await e.view();
  expect(back.scale).toBeCloseTo(moved.scale, 5);
  expect(back.x).toBeCloseTo(moved.x, 0);
  expect(back.y).toBeCloseTo(moved.y, 0);
  expect(await e.zoomText()).toBe(label);

  // A newly opened image fits again, not the old view.
  await e.btn("Close").click();
  await e.openImage(FIX.big);
  const reopened = await e.view();
  expect(reopened.scale).toBeCloseTo(fitted.scale, 5);
  expect(reopened.x).toBeCloseTo(fitted.x, 0);
  expect(reopened.y).toBeCloseTo(fitted.y, 0);
});

e2e("[#3] the crop box shows at the right place and size and Fit/Cover/Long side/Resize/Crop show their real state, after open and after a tab round trip", async (e) => {
  const check = async (when: string) => {
    const box = await e.page.evaluate(() => {
      const b = (globalThis as any).__spmController.stage.box;
      return { visible: b.visible(), x: b.x(), y: b.y(), w: b.width(), h: b.height() };
    });
    const doc = await e.sessionDoc();
    expect(box.visible, `${when}: crop box visible`).toBe(true);
    // A sticker session starts at 512×512 (SPEC §6) and the box is the whole canvas at its real place and size:
    // an offset box, a box of the wrong size or one scaled to the image would all read differently here.
    expect({ x: box.x, y: box.y, width: box.w, height: box.h }, `${when}: the box is the 512×512 canvas`).toEqual({
      x: 0,
      y: 0,
      width: 512,
      height: 512,
    });
    expect({ width: doc.width, height: doc.height }, `${when}: the canvas the box sits on`).toEqual({ width: 512, height: 512 });
    expect(await e.page.locator('button[data-tooltip^="Guide"]').getAttribute("aria-pressed")).toBe("true");
    // The 300×200 photo on that canvas: Fit, Cover and Long side are all real tools (each would change the
    // document), Resize is refused for its own reason and Crop has nothing outside its box.
    for (const stem of ["Fit in 512", "Cover 512", "Long side 512"]) {
      expect(await e.btn(stem).isDisabled(), `${when}: ${stem} is enabled`).toBe(false);
      const t = await e.title(e.btn(stem));
      expect(t.length, `${when}: ${stem} title not empty`).toBeGreaterThan(stem.length);
      expect(t, `${when}: ${stem} title`).not.toContain("There is nothing to resize");
    }
    expect(await e.btn("Resize").isDisabled(), `${when}: Resize is refused`).toBe(true);
    expect(await e.title(e.btn("Resize")), `${when}: Resize says why`).toContain("whole number of pixels");
    expect(await e.btn("Crop to").isDisabled(), `${when}: Crop has nothing outside the box`).toBe(true);
    expect(await e.btn("Crop to").innerText(), `${when}: the Crop label names the real box`).toBe("Crop to 512×512");
    expect(await e.title(e.btn("Crop to")), `${when}: Crop says why`).toContain("Everything is already inside the 512×512 box.");
  };
  await e.openImage(FIX.photo);
  await check("after open");
  await e.tab("Pack Manager");
  await e.tab("Editor");
  await e.settle(300);
  await check("after tab round trip");
});

/** Press and drag a gesture partway with the button held, hop to the Pack Manager and back (clicks fired on the nav buttons), button still down. */
async function midGestureRoundTrip(e: Ed, press: [number, number], to: [number, number]): Promise<void> {
  const a = await e.toClient(...press);
  const b = await e.toClient(...to);
  await e.page.mouse.move(a.x, a.y);
  await e.page.mouse.down();
  await e.page.mouse.move(b.x, b.y, { steps: 5 });
  await e.page.evaluate(() => (document.querySelector('button.nav-btn[data-view="pack-manager"]') as HTMLElement).click());
  await e.page.waitForSelector(`${ACTIVE_TAB}:has-text('Pack Manager')`);
  await e.settle(200);
  await e.page.evaluate(() => (document.querySelector('button.nav-btn[data-view="editor"]') as HTMLElement).click());
  await e.page.waitForSelector(`${ACTIVE_TAB}:has-text('Editor')`);
  await e.settle(300);
}

e2e("[#4] mid-drag Erase / Warp / Wand across an app-tab round trip: session, undo trail, pan/zoom intact, nothing thrown", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Paint");
  // zoom first, so "pan/zoom restored" means something
  const c = await e.toClient(256, 256);
  await e.page.mouse.move(c.x, c.y);
  await e.page.mouse.wheel(0, -200);
  await e.settle(250);
  for (const tool of ["Erase", "Warp"]) {
    await e.tool(tool).click();
    const trailBefore = await e.actions();
    const viewBefore = await e.view();
    const pixelsBefore = await areaAround(e, 240, 238, 40);
    await midGestureRoundTrip(e, [230, 230], [250, 245]);
    expect(await e.actions(), `${tool}: undo trail intact`).toEqual(trailBefore);
    expect(differing(pixelsBefore, await areaAround(e, 240, 238, 40)), `${tool}: the layer's pixels are untouched while the press is held`).toBe(0);
    expect((await e.layers()).length).toBe(1);
    const viewAfter = await e.view();
    expect(viewAfter.scale, `${tool}: zoom restored`).toBeCloseTo(viewBefore.scale, 5);
    expect(viewAfter.x).toBeCloseTo(viewBefore.x, 0);
    expect(viewAfter.y).toBeCloseTo(viewBefore.y, 0);
    await e.page.mouse.up();
    await e.settle(200);
  }
  await e.toolTab("Select");
  await e.tool("Wand").click();
  const trailBefore = await e.actions();
  const wandViewBefore = await e.view();
  await midGestureRoundTrip(e, [200, 200], [210, 212]);
  expect((await e.actions()).slice(0, trailBefore.length)).toEqual(trailBefore);
  const wandViewAfter = await e.view();
  expect(wandViewAfter.scale, "the wand's round trip keeps the zoom").toBeCloseTo(wandViewBefore.scale, 5);
  expect(wandViewAfter.x, "and the pan").toBeCloseTo(wandViewBefore.x, 0);
  expect(wandViewAfter.y).toBeCloseTo(wandViewBefore.y, 0);
  await e.page.mouse.up();
  await e.idle();
  expect(await e.say()).toBe("");
  expect(await e.tool("Wand").getAttribute("aria-pressed")).toBe("true");
  // The press that survived the round trip still produces the mask: the red quadrant in the layer's own grid.
  const wandRegion = composed(await selection(e), "the wand press across the round trip selected nothing");
  expect(wandRegion.contributions).toHaveLength(1);
  expect(wandRegion.contributions[0]).toMatchObject({ kind: "wand", op: "add", box: { x: 0, y: 0, width: 150, height: 100 } });
  expect((wandRegion.contributions[0] as WandFill).samples, "5 px inside the mask's top-left is covered, 5 px inside its bottom-right is not").toEqual([255, 0]);
  // The remounted selection is a real step: Ctrl+Z (before any Esc) removes exactly it, Ctrl+Y brings the same mask back.
  await e.page.keyboard.press("ControlOrMeta+z");
  expect(await selection(e), "Ctrl+Z undoes the selection the remounted press made").toBeNull();
  await e.page.keyboard.press("ControlOrMeta+y");
  expect(await selection(e), "Ctrl+Y brings the same mask back").toEqual(wandRegion);
  await e.page.keyboard.press("Escape");
  expect(await selection(e), "Esc then clears it").toBeNull();
});

// #4b: a stroke held across an app-tab switch is dropped; owner 2026-12-02: accepted behaviour (no test).

e2e("[#6] Ctrl+S mid-stroke is refused with the reason (no dialog); Ctrl+S otherwise opens Save; Ctrl+V pastes an image; Ctrl+X lifts a Cutout layer", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Paint");
  await e.tool("Erase").click();
  const a = await e.toClient(200, 230);
  const b = await e.toClient(250, 260);
  await e.page.mouse.move(a.x, a.y);
  await e.page.mouse.down();
  await e.page.mouse.move(b.x, b.y, { steps: 5 });
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.settle(200);
  expect(await e.say()).toBe(MID_STROKE);
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  await e.page.mouse.up();
  await e.settle(200);

  // The Save... button refuses the same way mid-stroke? (covered by saveRefusal); here Ctrl+S now opens the dialog.
  await e.page.keyboard.press("ControlOrMeta+s");
  await e.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Save sticker')");
  await e.page.locator("[data-slot=dialog-content] button:has-text('Cancel')").click();
  await e.page.waitForSelector("[data-slot=dialog-content]", { state: "detached" });

  // Paste (synthetic paste event carrying a PNG file; the real clipboard is the owner's).
  const layersBefore = (await e.layers()).length;
  await e.page.evaluate(async () => {
    const b = (window as any).__e2e.backend;
    const file = b.files.get("C:\\fixtures\\small.png");
    const dt = new DataTransfer();
    dt.items.add(new File([file.bytes], "clip.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await e.page.waitForFunction((n) => document.querySelectorAll(".editor-layers-list li").length === n + 1, layersBefore);
  expect((await e.layers()).at(-1)!.name).toBe("Pasted image");
  expect((await e.actions()).at(-1)).toBe("Paste image");
  // a paste with no image says so
  await e.page.evaluate(() => document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })));
  await e.settle(150);
  expect(await e.say()).toBe("The clipboard holds no image to paste.");

  // Ctrl+X: with nothing selected it says why; with a rectangle on one image layer it cuts.
  await e.page.keyboard.press("Escape");
  expect((await e.layers()).filter((l) => l.selected), "nothing selected").toHaveLength(0);
  await e.page.keyboard.press("ControlOrMeta+x");
  await e.settle(150);
  expect(await e.say()).toBe("Select the one image layer to cut from.");
  await e.page.keyboard.press("Escape");
  await e.toolTab("Select");
  await e.page.locator(".editor-layers-list li").first().click(); // two image layers now: say which to cut from
  await e.tool("Rectangle").click();
  await e.dragDoc([200, 200], [300, 300]);
  const n = (await e.layers()).length;
  // document point -> the source layer's own pixel (the Erase stroke at the top of this test took the area near 200-250 x 230-260, so the points are taken clear of it)
  const sourceAlpha = async (docX: number, docY: number) => {
    const t = (await e.sessionDoc()).layers[0].transform;
    return (await e.pixel(0, Math.round(docX - t.x), Math.round(docY - t.y)))[3];
  };
  expect(await sourceAlpha(285, 285), "the source pixel inside the rectangle is opaque before the cut").toBe(255);
  // Ctrl+X writes nothing to the system clipboard: a sentinel put there first must survive the cut.
  const SENTINEL = "spm-102 clipboard sentinel";
  await e.page.evaluate((t) => navigator.clipboard.writeText(t), SENTINEL);
  const sourceId = (await e.layers()).find((l) => l.selected)!.id;
  await e.page.keyboard.press("ControlOrMeta+x");
  await e.page.waitForFunction((k) => document.querySelectorAll(".editor-layers-list li").length === k + 1, n);
  expect(await e.page.evaluate(() => navigator.clipboard.readText()), "Ctrl+X left the system clipboard alone").toBe(SENTINEL);
  // The browser's clipboard cannot see the native side, so the sentinel alone would pass even if the cut wrote the
  // image through Rust: the app reaches the system clipboard's image formats only through clipboard_set_image
  // (clipboard_commands.rs), which the fake backend records as a call.
  expect((await e.calls()).filter((c) => c.startsWith("clipboard_")), "Ctrl+X ran no clipboard command").toEqual([]);
  expect((await e.actions()).at(-1)).toMatch(/Cut/);
  // Cut is the Cut tool, not a clipboard operation (SPEC §6): the selected pixels are lifted into a new
  // layer named "Cutout" (directly above the source, selected), and the source is transparent where they were.
  const layers = await e.layers();
  expect(layers.map((l) => l.name), "the new layer is named Cutout").toContain("Cutout");
  const cutout = layers.find((l) => l.name === "Cutout")!;
  expect(cutout.selected, "the cutout is the selected layer").toBe(true);
  // "Directly above the source" in the document's own layer order (index 0 is the bottom).
  const order = (await e.sessionDoc()).layers.map((l) => l.id);
  expect(order.indexOf(cutout.id), "the Cutout sits directly above its source layer").toBe(order.indexOf(sourceId) + 1);
  expect(await sourceAlpha(285, 285), "the source's pixels in the cut region are now transparent").toBe(0);
  expect(await sourceAlpha(350, 350), "while pixels outside the region are untouched").toBe(255);
  // one undo step: Undo brings the source pixels back and removes the layer
  await e.page.keyboard.press("ControlOrMeta+z");
  await e.settle(200);
  expect((await e.layers()).length, "Ctrl+Z undoes the whole cut").toBe(n);
  expect(await sourceAlpha(285, 285), "and the source pixels are back").toBe(255);
});

e2e("[#7] Esc cascade, innermost first: region, then the effect preview (selection kept), then the layer selection; an open text edit takes Esc alone", async (e) => {
  await e.openImage(FIX.photo);
  // region first, selection second
  await e.page.locator(".editor-layers-list li").first().click();
  await e.tool("Rectangle").click();
  await e.dragDoc([200, 200], [300, 300]);
  expect((await e.actions()).at(-1)).toBe("+ rectangle region");
  expect((await e.layers())[0].selected).toBe(true);
  await e.page.keyboard.press("Escape");
  expect((await e.actions()).at(-1)).not.toBe("+ rectangle region");
  expect((await e.layers())[0].selected, "layer stays selected after the region goes").toBe(true);
  await e.page.keyboard.press("Escape");
  expect((await e.layers())[0].selected).toBe(false);

  // effect: Outline previews on the selected layer; Esc discards only the effect (SPM-92), the selection stays
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  expect(await e.tool("Outline").getAttribute("aria-pressed")).toBe("true");
  await e.page.keyboard.press("Escape");
  expect(await e.tool("Outline").getAttribute("aria-pressed")).toBe("false");
  expect((await e.layers())[0].selected, "the effect Esc keeps the layer selection").toBe(true);
  await e.toolTab("Select");
  expect(await e.tool("Move").getAttribute("aria-pressed")).toBe("true");
  expect((await e.actions()).length, "nothing was applied").toBe(1);
  await e.page.keyboard.press("Escape");
  expect((await e.layers())[0].selected, "the next Esc clears the selection").toBe(false);

  // nothing selected, Outline active: Esc returns to Move (SPM-92; replaces "Esc with nothing selected changes nothing")
  expect((await e.layers()).filter((l) => l.selected)).toHaveLength(0);
  await e.toolTab("Effects");
  await e.tool("Outline").click();
  expect(await e.tool("Outline").getAttribute("aria-pressed")).toBe("true");
  await e.page.keyboard.press("Escape");
  expect(await e.tool("Outline").getAttribute("aria-pressed")).toBe("false");
  expect((await e.layers()).filter((l) => l.selected), "still nothing selected").toHaveLength(0);
  await e.toolTab("Select");
  expect(await e.tool("Move").getAttribute("aria-pressed")).toBe("true");

  // text: an open edit takes Esc, leaving the selection and the tool alone
  const toolNow = () => e.page.evaluate(() => (globalThis as any).__spmController.tool as string);
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Text");
  await e.page.locator('button[data-tooltip^="Add text"]').click();
  await e.page.waitForSelector("textarea.editor-text-edit");
  expect(await toolNow(), "the open edit runs on the Move tool").toBe("move");
  await e.page.keyboard.type("hello");
  await e.page.keyboard.press("Escape");
  await e.settle(200);
  expect(await e.page.locator("textarea.editor-text-edit").count()).toBe(0);
  expect((await e.layers()).length, "Esc cancelled the text: no text layer").toBe(1);
  expect((await e.layers())[0].selected, "the layer selection is untouched by the text Esc").toBe(true);
  expect(await toolNow(), "the text Esc leaves the tool alone").toBe("move");
  await e.page.keyboard.press("Escape");
  expect((await e.layers())[0].selected).toBe(false);
});

e2e("[#9] typing in the text box while panning; an app-tab switch mid-typing commits the text", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  await e.page.locator('button[data-tooltip^="Add text"]').click();
  await e.page.waitForSelector("textarea.editor-text-edit");
  await e.page.keyboard.type("pan");
  // pan with the middle button while the box is open: the box stays, the text stays, and the VIEW really moves
  const beforePan = await e.view();
  const panFrom = await e.toClient(100, 100);
  const panTo = await e.toClient(140, 130);
  await e.dragDoc([100, 100], [140, 130], { button: "middle" });
  const afterPan = await e.view();
  expect(afterPan.scale, "a pan never zooms").toBeCloseTo(beforePan.scale, 5);
  near(afterPan.x - beforePan.x, panTo.x - panFrom.x, 1.5);
  near(afterPan.y - beforePan.y, panTo.y - panFrom.y, 1.5);
  expect(await e.page.locator("textarea.editor-text-edit").count()).toBe(1);
  await e.page.keyboard.type("ned");
  expect(await e.page.locator("textarea.editor-text-edit").inputValue()).toBe("panned");
  // switch app tab mid-typing: the text commits
  await e.tab("Pack Manager");
  await e.tab("Editor");
  const layers = await e.layers();
  expect(layers.length).toBe(2);
  expect(layers.at(-1)).toMatchObject({ kind: "Text" });
  expect(layers.at(-1)!.name).toContain("panned");
});
