// Checklist "Canvas, shortcuts, drag and drop" (items 1-4, 6, 7, 9).
// Item numbers refer to tests/e2e/CHECKLIST.md.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { ACTIVE_TAB } from "./harness";

const MID_STROKE =
  "Save is blocked: an Erase, Restore or Warp operation is still in progress. Finish the operation first, then save.";

/** A closed triangle in document px, drawn as a freehand lasso loop. */
async function lassoTriangle(e: Ed, close = true): Promise<void> {
  const pts: [number, number][] = [
    [200, 200],
    [320, 210],
    [260, 320],
  ];
  const m = e.page.mouse;
  const a = await e.toClient(...pts[0]);
  await m.move(a.x, a.y);
  await m.down();
  for (const p of [...pts.slice(1), pts[0]]) {
    const c = await e.toClient(...p);
    await m.move(c.x, c.y, { steps: 6 });
  }
  await m.up();
  if (close) await e.page.keyboard.press("Enter");
  await e.settle(200);
}

e2e("[#1] every tool gesture is usable and undoable: Move, Rectangle, Lasso, Wand (+Shift, +Alt), Warp, Erase, Restore", async (e) => {
  await e.openImage(FIX.photo);
  const trail = async () => e.actions();
  expect(await trail()).toEqual(["Opened image"]);

  // Move: drag the layer.
  await e.dragDoc([256, 256], [300, 280]);
  expect(await trail()).toEqual(["Opened image", "Move layer"]);

  // Rectangle: a region step (selection steps nest under a Select row).
  await e.tool("Rectangle").click();
  await e.dragDoc([200, 200], [300, 300]);
  expect((await trail()).slice(-2)).toEqual(["Select", "+ rectangle region"]);
  await e.page.keyboard.press("Escape");

  // Lasso.
  await e.tool("Lasso").click();
  await lassoTriangle(e);
  expect((await trail()).at(-1)).toMatch(/lasso region/);
  await e.page.keyboard.press("Escape");

  // Wand: plain click, Shift-click adds a second region, Alt-click subtracts the first.
  await e.tool("Wand").click();
  const before = (await trail()).length;
  await e.clickDoc(200, 200); // the red quadrant (top-left of the layer's grid, moved by the drag)
  await e.clickDoc(380, 300, { shift: true }); // yellow quadrant
  const wand = (await trail()).slice(before);
  expect(wand.filter((r) => r === "+ wand region").length).toBe(2);
  await e.clickDoc(200, 200, { alt: true }); // subtract the red one again
  expect((await trail()).some((r) => r === "− wand region")).toBe(true);
  await e.page.keyboard.press("Escape");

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
  await e.dragDoc([256, 256], [290, 290]);
  expect((await trail()).at(-1)).toBe("Warp");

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

e2e("[#3] the crop box shows and Fit/Cover/Long side/Resize show their real state after open and after a tab round trip", async (e) => {
  const check = async (when: string) => {
    const box = await e.page.evaluate(() => {
      const b = (globalThis as any).__spmController.stage.box;
      return { visible: b.visible(), w: b.width(), h: b.height() };
    });
    expect(box.visible, `${when}: crop box visible`).toBe(true);
    expect(box.w * box.h, `${when}: crop box has an area`).toBeGreaterThan(0);
    expect(await e.page.locator('button[data-tooltip^="Guide"]').getAttribute("aria-pressed")).toBe("true");
    for (const stem of ["Fit in 512", "Cover 512", "Long side 512", "Resize", "Crop to"]) {
      const t = await e.title(e.btn(stem));
      expect(t, `${when}: ${stem} title`).not.toContain("There is nothing to resize");
      expect(t.length, `${when}: ${stem} title not empty`).toBeGreaterThan(stem.length);
    }
    // For a 300x200 image on a 512 canvas, Fit/Cover are real tools, Resize says what it needs.
    expect(await e.btn("Fit in 512").isDisabled()).toBe(false);
    expect(await e.title(e.btn("Resize"))).toContain("whole number of pixels");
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
    await midGestureRoundTrip(e, [230, 230], [250, 245]);
    expect(await e.actions(), `${tool}: undo trail intact`).toEqual(trailBefore);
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
  await midGestureRoundTrip(e, [200, 200], [210, 212]);
  expect((await e.actions()).slice(0, trailBefore.length)).toEqual(trailBefore);
  await e.page.mouse.up();
  await e.idle();
  expect(await e.say()).toBe("");
  expect(await e.tool("Wand").getAttribute("aria-pressed")).toBe("true");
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
  await e.page.keyboard.press("Control+s");
  await e.settle(200);
  expect(await e.say()).toBe(MID_STROKE);
  expect(await e.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  await e.page.mouse.up();
  await e.settle(200);

  // The Save... button refuses the same way mid-stroke? (covered by saveRefusal); here Ctrl+S now opens the dialog.
  await e.page.keyboard.press("Control+s");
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
  await e.page.keyboard.press("Control+x");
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
  await e.page.keyboard.press("Control+x");
  await e.page.waitForFunction((k) => document.querySelectorAll(".editor-layers-list li").length === k + 1, n);
  expect(await e.page.evaluate(() => navigator.clipboard.readText()), "Ctrl+X left the system clipboard alone").toBe(SENTINEL);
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
  await e.page.keyboard.press("Control+z");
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
  await e.page.locator(".editor-layers-list li").first().click();
  await e.toolTab("Text");
  await e.page.locator('button[data-tooltip^="Add text"]').click();
  await e.page.waitForSelector("textarea.editor-text-edit");
  await e.page.keyboard.type("hello");
  await e.page.keyboard.press("Escape");
  await e.settle(200);
  expect(await e.page.locator("textarea.editor-text-edit").count()).toBe(0);
  expect((await e.layers()).length, "Esc cancelled the text: no text layer").toBe(1);
  expect((await e.layers())[0].selected, "the layer selection is untouched by the text Esc").toBe(true);
  await e.page.keyboard.press("Escape");
  expect((await e.layers())[0].selected).toBe(false);
});

e2e("[#9] typing in the text box while panning; an app-tab switch mid-typing commits the text", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  await e.page.locator('button[data-tooltip^="Add text"]').click();
  await e.page.waitForSelector("textarea.editor-text-edit");
  await e.page.keyboard.type("pan");
  // pan with the middle button while the box is open: the box stays, the text stays
  await e.dragDoc([100, 100], [140, 130], { button: "middle" });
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
