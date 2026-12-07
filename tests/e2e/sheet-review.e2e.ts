// The measurable parts of the CHECKLIST's Sheet-reviewed (S-xx) lines: the
// numbers behind what the owner judges by eye in `bun run e2e:sheet` —
// WCAG contrast ratios of text against the background it really paints on,
// bounds, overlap, clipping, wrapping, cursors and copy. Every test name
// starts with its S id (tests/e2e/CHECKLIST.md). What stays with the owner is
// the eye's half (composition, taste, "feels right"), which no headless run
// can judge; these tests pin what a machine can. S-12's "contrast across
// themes" half is why every measurement here runs in BOTH themes.
import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import { box, inside, overlaps, textContrast, colors, contrast, propAgainst } from "./harness/measure";
import { diffPngs } from "./harness/png-diff";
import { seedSheetLibrary } from "./harness/sheet-seed";
import { BASE_URL, REPO } from "./harness/index";

const THEMES = ["light", "dark"] as const;

/** The sheet's mixed-state Library (harness/sheet-seed.ts), through the fake's own test controls. */
async function seedSheetState(e: Ed): Promise<Pm> {
  const pm = new Pm(e);
  await pm.run(seedSheetLibrary, null);
  return pm;
}

/** The current viewport as a box, for in-bounds checks. */
async function viewportBox(e: Ed) {
  const v = e.page.viewportSize()!;
  return { x: 0, y: 0, width: v.width, height: v.height };
}

e2e("[S-01] the empty Editor: the copy, the Open image button, and the workspace with its tabs hidden — contrast measured", async (e) => {
  const pm = new Pm(e);
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await e.tab("Editor");
    // The workspace and its tab rows are hidden with no session (EditorApp).
    const workspace = e.page.locator(".editor-workspace");
    expect(await workspace.getAttribute("hidden")).not.toBe(null);
    expect(await e.page.locator(".editor-tabrow").first().isVisible()).toBe(false);
    // The copy the owner reads.
    expect(await e.page.locator(".editor-empty p").first().innerText()).toBe("Open an image to start editing.");
    const muted = e.page.locator(".editor-empty p.muted");
    expect(await muted.innerText()).toContain("Images larger than 2000×2000 can be scaled to fit.");
    // The numbers: both paragraphs and the button's label clear WCAG AA for text.
    expect(await textContrast(e.page, ".editor-empty p:not(.muted)"), `${theme}: the empty state's copy`).toBeGreaterThanOrEqual(4.5);
    expect(await textContrast(e.page, ".editor-empty p.muted"), `${theme}: the empty state's muted copy`).toBeGreaterThanOrEqual(4.5);
    const openButton = await colors(e.page, ".editor-empty button.primary");
    expect(contrast(openButton.color, openButton.background), `${theme}: the Open image label`).toBeGreaterThanOrEqual(4.5);
  }
});

e2e("[S-02] an open session at 1280: the panels, the stage and the status strip are in bounds and nothing overlaps or clips", async (e) => {
  await e.openImage(FIX.photo);
  const view = await viewportBox(e);
  const tools = await box(e.page.locator(".editor-tools"));
  const canvas = await box(e.page.locator(".editor-canvas .konvajs-content"));
  const layers = await box(e.page.locator(".editor-layers"));
  const status = await box(e.page.locator(".editor-status"));
  for (const [name, part] of [["tools", tools], ["canvas", canvas], ["layers", layers], ["status strip", status]] as const) {
    expect(inside(part, view), `${name} inside the 1280x860 viewport`).toBe(true);
  }
  expect(overlaps(tools, canvas), "the tools panel does not overlap the stage").toBe(false);
  expect(overlaps(layers, canvas), "the layers panel does not overlap the stage").toBe(false);
  expect(overlaps(status, tools), "the status strip does not overlap the panels").toBe(false);
  // Nothing spills at the page level (the tools panel's tab leaves and the
  // picker popups deliberately paint over the canvas past the panel edge —
  // editor.css keeps their z-order above it — so the page itself is the bound).
  expect(
    await e.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    "no page-level sideways scroll at 1280",
  ).toBe(0);

  // The reference-pixel half (r2-c): the STAGE as painted, per theme, compared
  // against a recorded reference with a tolerance — a stage that is pinched,
  // mis-scaled or shifted while staying in bounds fails here, which no bounds
  // check can catch. The reference PNGs sit beside this file
  // (s02-stage-<theme>.png), recorded from this same deterministic scene —
  // the fake's fixture image at this same viewport, through the same clip:
  // `S02_RECORD=1` re-records them (tests/e2e/README.md). They are
  // renderer-specific: a new machine or Chromium version re-records them
  // too. The decode-and-diff is the harness helper png-diff.ts (in-page, no
  // Node-side PNG decoder): the mean per-channel delta absorbs the renderer's
  // rounding, the outlier share catches any real shift.
  const pm = new Pm(e);
  const stageBox = await box(e.page.locator(".editor-canvas"));
  const RECORD = process.env.S02_RECORD === "1";
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await e.tab("Editor"); // the tab restores the open session with its stage
    await e.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shot = await e.page.screenshot({ clip: stageBox });
    const refPath = join(REPO, "tests", "e2e", `s02-stage-${theme}.png`);
    if (RECORD) {
      writeFileSync(refPath, shot);
      continue;
    }
    const reference = readFileSync(refPath);
    const diff = await diffPngs(e.page, shot, reference);
    expect(`${diff.width}x${diff.height}`, `${theme}: the stage clip is the reference's own size (${diff.refWidth}x${diff.refHeight})`).toBe(`${diff.refWidth}x${diff.refHeight}`);
    expect(diff.mean, `${theme}: the stage's mean per-pixel channel delta against the reference`).toBeLessThanOrEqual(2);
    expect(diff.outliers, `${theme}: the share of pixels that moved by more than a rounding step`).toBeLessThanOrEqual(0.005);
  }
});

e2e("[S-03] the Editor at its 1100px floor: the top row's ten buttons stay on one line and neither side panel clips", async (e) => {
  await e.openImage(FIX.photo);
  await e.page.setViewportSize({ width: 1100, height: 860 });
  await e.settle(400);
  const buttons = await e.page.locator(".editor-toolbar button").all();
  expect(buttons.length, "the top row's button count (Undo, Redo, the four sizing tools, Guide, Crop, Save, Close)").toBe(10);
  const centers = (await Promise.all(buttons.map((b) => b.boundingBox()))).map((t) => t!.y + t!.height / 2);
  // One line: the centres' spread, not a rounded bucket (a 2px bucket can
  // hide a third-row centre that rounds into the same bucket).
  expect(Math.max(...centers) - Math.min(...centers), "every toolbar button sits on one line (centres within 2px)").toBeLessThanOrEqual(2);
  const toolbar = await e.page.locator(".editor-toolbar").evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
  expect(toolbar.sw, "the toolbar does not overflow horizontally").toBeLessThanOrEqual(toolbar.cw);
  const view = await viewportBox(e);
  const canvas = await box(e.page.locator(".editor-canvas .konvajs-content"));
  // The right panel keeps its columns; the left panel is `overflow: visible`
  // by design (its font popup overlays the canvas past the 192px edge), so
  // its floor checks are bounds, no overlap with the stage, no page-level
  // sideways scroll, and that the taller 860 window keeps it OUT of the
  // shrunk-window scroll mode (the 600 floor owns that mode, item 44).
  const fits = await e.page.locator(".editor-layers").evaluate((n) => n.scrollWidth <= n.clientWidth);
  expect(fits, "the right panel keeps its columns without horizontal clipping at 1100").toBe(true);
  const tools = await box(e.page.locator(".editor-tools"));
  expect(inside(tools, view), "the left panel in bounds at 1100").toBe(true);
  expect(overlaps(tools, canvas), "the left panel does not overlap the stage at 1100").toBe(false);
  expect(await e.page.locator(".editor-tools-body[data-scroll='1']").count(), "the left panel stays out of its shrunk scroll mode at 1100x860").toBe(0);
  expect(
    await e.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    "no page-level sideways scroll at 1100",
  ).toBe(0);
  const tabrow = await e.page.locator(".editor-layers .editor-tabrow").evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
  expect(tabrow.sw, "the right panel's tab row keeps its columns on one line").toBeLessThanOrEqual(tabrow.cw);
  // The empty Editor at the same width: the session controls stay hidden and the empty state fits.
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  expect(await e.page.locator(".editor-workspace").getAttribute("hidden")).not.toBe(null);
  expect(inside(await box(e.page.locator(".editor-empty button.primary")), view)).toBe(true);
});

e2e("[S-04] the Pack list with mixed states, in both themes: the badge matrix, the aligned columns, the row thumbnails, and the badges' contrast", async (e) => {
  const pm = await seedSheetState(e);
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await pm.showList();
    expect(await pm.count()).toBe("5 packs");
    const byTitle = (rows: Awaited<ReturnType<typeof pm.rows>>) => Object.fromEntries(rows.map((r) => [r.title, r]));
    const rows = byTitle(await pm.rows());
    // The badge matrix, exactly: most severe first, +N for the other issue lines.
    expect(rows["Big"].status).toBe("121 / 120");
    expect(rows["Big"].statusTitle).toBe("121 stickers: Telegram allows at most 120");
    expect(rows["Dogs"].status).toBe("Thumbnail Missing");
    expect(rows["Dogs"].statusTitle).toBe("The thumbnail file is Missing");
    expect(rows["Messy"].status).toBe("1 Missing +1");
    expect(rows["Messy"].statusTitle).toBe("1 sticker is Missing\n2 stickers' Emoji Strings are outside 1–20");
    expect(rows["Cats"].status).toBe("Ready to upload");
    expect(rows["Birds"].status, "a clean Live pack reads nothing").toBe("");
    expect(rows["Birds"].phase).toBe("Live");
    // The numbers: every issue badge's text clears WCAG AA on its tone fill, in this theme.
    for (const title of ["Big", "Dogs", "Messy", "Cats"]) {
      const selector = `li.pm-pack-row[data-id="${rows[title].id}"] .pm-status-cell [data-slot=badge]`;
      expect(await textContrast(e.page, selector), `${theme}: the ${title} badge's text`).toBeGreaterThanOrEqual(4.5);
    }
    // The columns: every row's grip, thumbnail and title sit at the same x, and
    // the status badges share one column (right-aligned inside it).
    const cells = await e.page.$$eval("li.pm-pack-row[data-id]", (lis) =>
      lis.map((li) => {
        const r = (el: Element) => el.getBoundingClientRect();
        return {
          grip: r(li.querySelector(".pm-grip")!).x,
          thumb: r(li.querySelector(".pm-row-thumb")!).x,
          open: r(li.querySelector(".pm-pack-open")!).x,
          statusRight: r(li.querySelector(".pm-status-cell")!).right,
        };
      }),
    );
    for (const key of ["grip", "thumb", "open", "statusRight"] as const) {
      const xs = cells.map((c) => c[key]);
      expect(Math.max(...xs) - Math.min(...xs), `${theme}: the ${key} column is aligned`).toBeLessThanOrEqual(1);
    }
    // The row thumbnails: every pack has its thumb cell, drawn or dashed.
    expect(await e.page.locator("li.pm-pack-row .pm-row-thumb").count()).toBe(5);
  }
});

e2e("[S-05] the pack view with a Missing sticker, in both themes: the banner's contrast, the warn count, the dashed boundary, the blocked actions and the notice", async (e) => {
  const pm = await seedSheetState(e);
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await pm.showList();
    await pm.openByRowClick("Messy");
    const ids = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
    await pm.tile(ids[3]).click(); // the Missing one
    await pm.settle(300);
    // The dashed warning boundary on the Missing art, and its label legible.
    expect(await e.page.locator(".pm-tile.missing").count()).toBe(1);
    expect(await e.page.locator(".pm-tile.missing").evaluate((n) => getComputedStyle(n).borderStyle)).toBe("dashed");
    expect(await e.page.locator(".pm-tile.missing .pm-missing-art").innerText()).toContain("Missing");
    expect(await textContrast(e.page, ".pm-tile.missing .pm-missing-art")).toBeGreaterThanOrEqual(4.5);
    // The warn count carries the warning tone and says the number.
    expect(await pm.countWarns()).toBe(true);
    expect(await pm.stickerCount()).toBe("4 stickers");
    // The banner and its disabled actions with their reasons.
    const banner = await pm.panelBanner();
    expect(banner).toContain("Missing: the file for this sticker is not in the pack folder");
    const edit = pm.panelButton("Edit");
    expect(await edit.isDisabled()).toBe(true);
    expect(await pm.title(edit)).toContain("This sticker's file is Missing; replace it first.");
    const send = pm.panelButton("Send to pack");
    expect(await send.isDisabled()).toBe(true);
    // The banner's text clears WCAG AA against its warn fill.
    expect(await textContrast(e.page, ".pm-panel .pm-banner"), `${theme}: the Missing banner`).toBeGreaterThanOrEqual(4.5);
    // Refresh stages the notice line, and it is legible too.
    await pm.refreshButton.click();
    await pm.settle(400);
    expect(await pm.notice(), `${theme}: the Refresh notice`).toBe("Checked the pack folder: 1 Missing.");
    expect(await textContrast(e.page, ".pm-banner-info .pm-banner-body"), `${theme}: the notice line`).toBeGreaterThanOrEqual(4.5);
  }
});

e2e("[S-06] Reorder mode, in both themes: the grab cursors, the success tint, the drag ghost, the instructions that replace the details, and the Done button", async (e) => {
  const pm = await seedSheetState(e);
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await pm.showList();
    await pm.openByRowClick("Messy");
    const ids = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
    // The rest-state paint, to compare the reorder tint against.
    const restPaint = await pm.tile(ids[0]).evaluate((n) => getComputedStyle(n).backgroundColor);
    await pm.reorderButton.click();
    await pm.settle(400);
    // The drag affordance: every tile is a grab handle in Reorder mode.
    const cursor = await pm.tile(ids[0]).evaluate((n) => getComputedStyle(n).cursor);
    expect(cursor, `${theme}: the tiles carry the grab cursor in Reorder mode`).toBe("grab");
    // The tint: the shared success tone the mode paints on every tile.
    const tint = await pm.tile(ids[0]).evaluate((n) => ({ tone: n.classList.contains("tone-success") && n.classList.contains("tone-surface"), paint: getComputedStyle(n).backgroundColor }));
    expect(tint.tone, `${theme}: the reorder tiles carry the success surface tone`).toBe(true);
    expect(tint.paint, `${theme}: the tint actually paints over the rest state`).not.toBe(restPaint);
    // The instructions replace the detail panel while nothing is selected.
    expect(await pm.panel()).toContain("Reorder mode: drag a sticker to its new place, one at a time. Selection is off. Files are renamed to match.");
    expect(await textContrast(e.page, ".pm-panel")).toBeGreaterThanOrEqual(4.5);
    expect(await pm.reorderButton.innerText()).toBe("Done reordering");
    // The Missing tile keeps its dashed warning boundary over the reorder fill.
    expect(await pm.tile(ids[3]).evaluate((n) => getComputedStyle(n).borderStyle)).toBe("dashed");
    // The ghost: a drag paints the floating copy and marks the source tile;
    // the ghost's centre FOLLOWS the pointer, checked at two different
    // positions; releasing the pointer outside the grid drops nothing and the
    // ghost goes (the grid holds the pointer capture, so the move still
    // reaches it). The tolerance covers the transform's sub-pixel rounding.
    const tile0 = (await pm.tile(ids[0]).boundingBox())!;
    const m = e.page.mouse;
    const ghost = e.page.locator(".pm-drag-ghost");
    await m.move(tile0.x + tile0.width / 2, tile0.y + tile0.height / 2);
    await m.down();
    const follows = async (px: number, py: number) => {
      await m.move(px, py, { steps: 4 });
      const g = (await ghost.boundingBox())!;
      expect(Math.abs(g.x + g.width / 2 - px), `${theme}: the ghost's centre tracks the pointer (x at ${px})`).toBeLessThanOrEqual(2);
      expect(Math.abs(g.y + g.height / 2 - py), `${theme}: the ghost's centre tracks the pointer (y at ${py})`).toBeLessThanOrEqual(2);
    };
    await follows(10, 10);
    await follows(tile0.x + tile0.width * 0.9, tile0.y + tile0.height * 0.9);
    expect(await pm.tile(ids[0]).evaluate((n) => n.classList.contains("dragging"))).toBe(true);
    await m.up();
    await e.settle(300);
    expect(await e.page.locator(".pm-drag-ghost").count()).toBe(0);
    await pm.reorderButton.click(); // Done reordering, for the next theme's clean start
    await pm.settle(300);
  }
});

e2e("[S-07] the Upload list over a 121-sticker Draft, in both themes: both note lines, the ten-emoji sample, the thumbnail row's note, aligned columns, no clipping or wrapping, at 1280 and 1100", async (e) => {
  const pm = await seedSheetState(e);
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await pm.showList();
    await pm.openByRowClick("Big");
    await pm.openUploadList();
    /**
     * Every measurement re-captures the dialog's box, so the 1100 leg is
     * measured against the dialog as it is THEN, not the one from 1280.
     */
    const measure = async () => {
      const dialogBox = await box(pm.page.locator(".ul-dialog [data-slot=dialog-content], .ul-dialog").last());
      // The two note lines, asserted at whatever width this leg runs at —
      // their exact text, and that they are really shown there (innerText
      // falls back to textContent on a display:none node, so a line folded
      // away by a narrow-width rule would otherwise still read as present).
      const notes = pm.page.locator(".ul-dialog .ul-note");
      expect(await notes.count(), "the dialog shows its two note lines").toBe(2);
      expect((await notes.allInnerTexts()).map((t) => t.trim())).toEqual([
        "This pack is a Draft: press Go Live once @Stickers' /publish succeeds.",
        "This pack has 121 stickers; Telegram allows at most 120. Remove 1 before uploading.",
      ]);
      expect(
        await notes.evaluateAll((ns) => ns.every((n) => n.getBoundingClientRect().height > 0 && n.getBoundingClientRect().width > 0)),
        `${theme} at ${dialogBox.width}px: both note lines are shown, not folded away`,
      ).toBe(true);
      // The columns line up across EVERY sticker row: #N, preview, Open in
      // explorer, copy, the emoji box (the thumbnail row has no #N and no
      // copy button, so it is measured by its own note below).
      const rowsData = await pm.page.$$eval(".ul-list > li", (lis) =>
        lis
          .filter((li) => li.querySelector(".pm-pos") !== null)
          .map((li) => ({
            pos: (li.querySelector(".pm-pos") as HTMLElement).getBoundingClientRect().x,
            prev: (li.querySelector(".ul-prev") as HTMLElement).getBoundingClientRect().x,
            open: (li.querySelector(".ul-open") as HTMLElement).getBoundingClientRect().x,
            copy: (li.querySelector(".ul-copy-cell button") as HTMLElement).getBoundingClientRect().x,
            box: (li.querySelector("textarea") as HTMLElement).getBoundingClientRect().x,
          })),
      );
      expect(rowsData.length, "every one of the 121 sticker rows is measured").toBe(121);
      for (const key of ["pos", "prev", "open", "copy", "box"] as const) {
        const xs = rowsData.map((r) => r[key]);
        expect(Math.max(...xs) - Math.min(...xs), `${theme} at ${dialogBox.width}px: the ${key} column is aligned`).toBeLessThanOrEqual(1);
      }
      // The copy button fully visible on EVERY row: each button is scrolled
      // into view inside the list (rows scroll, so a row off-screen now would
      // otherwise never be measured) and then checked against every ancestor
      // that could cut it — its own cell, the list, the dialog — and the
      // window. Nothing may clip any part of it.
      const vis = await pm.page.evaluate(() => {
        const cutBy = (el: HTMLElement): boolean => {
          const r = el.getBoundingClientRect();
          let node: HTMLElement | null = el.parentElement;
          while (node) {
            const cs = getComputedStyle(node);
            if (/(auto|scroll|hidden|clip)/.test(`${cs.overflow} ${cs.overflowX} ${cs.overflowY}`)) {
              const c = node.getBoundingClientRect();
              if (r.left < c.left - 0.5 || r.right > c.right + 0.5 || r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) return true;
            }
            node = node.parentElement;
          }
          return r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5;
        };
        const buttons = Array.from(document.querySelectorAll<HTMLElement>(".ul-copy-cell button"));
        const cut: number[] = [];
        buttons.forEach((b, i) => {
          b.scrollIntoView({ block: "nearest", inline: "nearest" });
          if (cutBy(b)) cut.push(i);
        });
        return { total: buttons.length, cut };
      });
      expect(vis.total, "every sticker row carries a copy button").toBe(121);
      expect(vis.cut, `${theme} at ${dialogBox.width}px: every copy button fully visible, its row scrolled into view`).toEqual([]);
      // No row's emoji box wraps or spills its fixed rows.
      const wrapped = await pm.page.$$eval(".ul-list > li textarea", (boxes) =>
        boxes.map((n) => ({ text: (n as HTMLTextAreaElement).value, fits: n.scrollHeight <= n.clientHeight + 1 })),
      );
      expect(wrapped.every((w) => w.fits), `${theme} at ${dialogBox.width}px: every emoji box fits without spilling`).toBe(true);
      // The thumbnail row: last, unnumbered, no copy button, and its note.
      const thumbRow = pm.page.locator(".ul-list > li").last();
      expect(await thumbRow.evaluate((n) => n.classList.contains("thumb"))).toBe(true);
      expect(await thumbRow.locator(".pm-pos").count()).toBe(0);
      expect(await thumbRow.locator(".ul-copy-cell button").count()).toBe(0);
      expect(await thumbRow.locator(".ul-thumb-note").innerText()).toBe("Thumbnail — no emoji");
      return dialogBox;
    };
    await measure();
    // The ten-emoji row wraps inside its box: the content fits the four rows without spilling.
    const tenBox = pm.page.locator(".ul-list > li textarea").first();
    expect([...(await tenBox.inputValue())].length).toBe(10);
    const fits = await tenBox.evaluate((n) => n.scrollHeight <= n.clientHeight + 1);
    expect(fits, "ten emoji fit the box's four rows").toBe(true);
    await pm.clickDialog("Close");

    // The same dialog at the 1100px floor: columns aligned, nothing clipped or wrapped horizontally.
    await e.page.setViewportSize({ width: 1100, height: 860 });
    await pm.settle(400);
    await pm.openUploadList();
    const narrowBox = await measure();
    expect(narrowBox.width, `${theme}: the dialog still fits the 1100 window`).toBeLessThanOrEqual(1100);
    await pm.clickDialog("Close");
    await e.page.setViewportSize({ width: 1280, height: 860 });
    await pm.settle(400);
  }
});

e2e("[S-08] Settings, in both themes: the staged custom font, its error line, the mono Library path — contrast and bounds measured", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  // Stage a custom font through the real flow once: the "Using:" row the
  // sheet shows. (Switching away and back reuses the remembered file with no
  // picker, ST-02, so the staging happens before the theme loop.)
  await pm.run(async (b) => b.addFontFile("C:\\fixtures\\emoji.ttf"), null);
  await e.answerDialog("C:\\fixtures\\emoji.ttf");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(600);
  expect((await pm.emojiUsing()).replace(/\s+/g, " ").trim()).toBe("Using: C:\\fixtures\\emoji.ttf");
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    // The refused re-pick the sheet stages: the error line.
    await e.answerDialog("C:\\fixtures\\notes.txt");
    await pm.page.locator('.card button:has-text("Choose another file…")').click();
    await pm.settle(600);
    const [message] = await pm.cardMessages("Emoji font");
    expect(message, `${theme}: the refusal's message`).toBe("not a .ttf, .otf or .woff2 font file: C:\\fixtures\\notes.txt");
    // The numbers: the "Using:" row and the error line both clear WCAG AA, the path is mono.
    expect(await textContrast(e.page, ".card p.muted:not([hidden])"), `${theme}: the "Using:" row`).toBeGreaterThanOrEqual(4.5);
    expect(await textContrast(e.page, ".card p.message:not(:empty)"), `${theme}: the error line`).toBeGreaterThanOrEqual(4.5);
    const mono = await pm.card("Library path").locator("code.path").evaluate((n) => getComputedStyle(n).fontFamily);
    expect(mono.toLowerCase()).toContain("mono");
    // The Settings page scrolls vertically, so a card may sit below the fold —
    // what must never happen is a card wider than the window or clipped sideways.
    const page2 = await e.page.locator("section.view").evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
    expect(page2.sw, `${theme}: nothing spills horizontally out of the Settings view`).toBeLessThanOrEqual(page2.cw);
  }
});

e2e("[S-09] the first-run screen, in both themes: the welcome copy, the default path, the two buttons and the muted note — contrast measured", async (e) => {
  const pm = new Pm(e);
  for (const theme of THEMES) {
    // The theme preference lives in localStorage, so the first-run page
    // (its own URL, no app shell) renders in the theme chosen here.
    await e.page.goto(BASE_URL);
    await e.page.waitForFunction(() => (window as any).__e2e !== undefined);
    await e.page.evaluate(() => (window as any).__e2e.ready);
    await pm.switchTheme(theme);
    await e.page.goto(`${BASE_URL}?library=unconfigured`);
    await e.page.waitForSelector(".first-run");
    await e.settle(400);
    expect(await e.page.locator(".first-run h1").innerText()).toBe("Welcome to Stickerpack Maker");
    expect(await e.page.locator(".first-run > p").first().innerText()).toContain("keeps every pack and sticker file in a Library");
    expect(await e.page.locator(".first-run code.path").innerText()).toBe("C:\\Users\\owner\\Documents\\Stickerpack Library");
    const labels = (await e.page.locator(".first-run .actions button").allInnerTexts()).map((t) => t.trim());
    expect(labels).toEqual(["Choose folder…", "Create Library"]);
    expect(await e.page.locator(".first-run p.muted").last().innerText()).toContain("You can re-point at another Library or create a fresh one later in Settings.");
    // The numbers: the copy, the path and the muted note all clear WCAG AA in this theme.
    expect(await textContrast(e.page, ".first-run > p"), `${theme}: the welcome copy`).toBeGreaterThanOrEqual(4.5);
    expect(await textContrast(e.page, ".first-run code.path"), `${theme}: the default path`).toBeGreaterThanOrEqual(4.5);
    expect(await textContrast(e.page, ".first-run p.muted:last-of-type"), `${theme}: the muted note`).toBeGreaterThanOrEqual(4.5);
    // Each button on its own, measured against the window: the container
    // fitting says nothing about a button pushed out of it.
    const view = await viewportBox(e);
    const actionButtons = e.page.locator(".first-run .actions button");
    const outside: string[] = [];
    for (let i = 0; i < (await actionButtons.count()); i++) {
      const b = actionButtons.nth(i);
      if (!inside(await box(b), view)) outside.push((await b.innerText()).trim());
    }
    expect(outside, `${theme}: every first-run button sits inside the window`).toEqual([]);
  }
});

/** One in-app dialog, opened through its own controls: the S-10 table's entry. */
interface DialogSlot {
  name: string;
  /** The SPEC's title for it (always asserted). */
  title: string;
  /** The footer buttons, in order (always asserted). */
  buttons: string[];
  /** The focused safe choice (asserted when given; some dialogs focus a field instead). */
  safe?: string;
  /** Open it through its own controls and wait for it. */
  open: () => Promise<void>;
  /** Dismiss it, leaving the app ready for the next slot. */
  close: () => Promise<void>;
  /** Extra copy the SPEC words for this dialog. */
  copy?: () => Promise<void>;
}

e2e(
  "[S-10] EVERY in-app dialog the sheet photographs, in both themes: title, button order, focused safe choice, bounds and body contrast — one parametrised loop over the dialog table",
  async (e) => {
    const pm = await seedSheetState(e);
    const wait = (title: string) => e.page.waitForSelector(`[data-slot=dialog-content] h2:has-text('${title}')`);
    const last = () => e.page.locator("[data-slot=dialog-content]").last();
    const bodyText = () => last().locator(".app-dialog-body").innerText();
    const cancel = async () => {
      await pm.clickDialog("Cancel");
    };
    // Which pack view a slot needs: every slot navigates there itself, so the
    // table's order carries no hidden state — a slot can be moved or run
    // alone and still set up what it asserts on.
    const at = async (place: "messy" | "cats" | "birds" | "list") => {
      await pm.showList();
      if (place !== "list") await pm.openByRowClick(place === "messy" ? "Messy" : place === "cats" ? "Cats" : "Birds");
    };
    const messyIds = () => pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
    // The Editor's Open control lives on the empty state only, and the shell
    // mounts just the active view (shell.tsx's mountScreen → mount.ts), so
    // the Editor tab is switched to FIRST — on another tab the Editor's DOM
    // is not merely hidden but absent. Then a slot that needs the empty
    // Editor — or a session of its own — closes whatever session is open. No
    // slot leaves a dirty editor, so Close is immediate and no dialog appears.
    const emptyEditor = async () => {
      await e.tab("Editor");
      if (await e.page.locator(".editor-workspace:not([hidden])").count()) {
        await e.btn("Close").click();
        await e.page.waitForSelector(".editor-empty:not([hidden])");
      }
    };
    const freshSession = async () => {
      await emptyEditor();
      await e.openImage(FIX.photo);
    };

    const DIALOGS: readonly DialogSlot[] = [
      // ---- The Editor's dialogs (a session is open unless the slot says otherwise) ----
      {
        name: "Image too large (the import cap question)",
        title: "Image too large",
        buttons: ["Scale to fit", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("This image is 2100×300, larger than 2000×2000.");
        },
        open: async () => {
          await emptyEditor();
          await e.answerDialog(FIX.huge);
          await e.page.locator(".editor-empty:not([hidden]) button.primary").click();
          await wait("Image too large");
        },
        close: cancel,
      },
      {
        name: "Save sticker",
        title: "Save sticker",
        buttons: ["Save", "Cancel"],
        open: async () => {
          await freshSession();
          await e.openSave();
          await e.pickPack("Cats");
        },
        close: cancel,
      },
      {
        name: "Too large as PNG (the WEBP offer, stacked on the save dialog)",
        title: "Too large as PNG",
        buttons: ["Save as WEBP", "Cancel"],
        safe: "Cancel",
        open: async () => {
          await freshSession();
          await e.setSizes({ png: [600 * 1024] });
          await e.openSave();
          await e.pickPack("Cats");
          await e.pressSave();
          await wait("Too large as PNG");
        },
        close: async () => {
          await cancel(); // the offer
          await cancel(); // the save dialog under it
          await e.setSizes({});
        },
      },
      {
        name: "Too large even as WEBP (the give-up question, stacked)",
        title: "Too large even as WEBP",
        buttons: ["Maybe I can fix it", "Nah fuck it"],
        safe: "Maybe I can fix it",
        open: async () => {
          await freshSession();
          await e.setSizes({ png: [600 * 1024], webp: [700 * 1024] });
          await e.openSave();
          await e.pickPack("Cats");
          await e.pressSave();
          await wait("Too large as PNG");
          await pm.clickDialog("Save as WEBP");
          await wait("Too large even as WEBP");
        },
        close: async () => {
          // "Maybe I can fix it" ends the save attempt: the give-up question
          // was the whole flow's end (the save dialog is gone with it).
          await pm.clickDialog("Maybe I can fix it");
          await e.setSizes({});
        },
      },
      {
        name: "Download the background removal model?",
        title: "Download the background removal model?",
        buttons: ["Download", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("Background removal needs a one-time download of its model");
        },
        open: async () => {
          await freshSession();
          await e.backend((b) => void (b.modelDownloaded = false));
          await e.toolTab("Paint");
          await e.btn("Remove background").click();
          await wait("Download the background removal model?");
        },
        close: async () => {
          await cancel();
          await e.backend((b) => void (b.modelDownloaded = true));
          await e.toolTab("Select");
        },
      },
      {
        name: "Dropped image (a file dropped onto the open session)",
        title: "Dropped image",
        buttons: ["Add as layer", "Open instead", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("What should happen to “small.png”?");
        },
        open: async () => {
          await freshSession();
          await e.page.evaluate(() =>
            (window as any).__e2e.emit("tauri://drag-drop", { paths: ["C:\\fixtures\\small.png"], position: { x: 400, y: 300 } }),
          );
          await wait("Dropped image");
        },
        close: cancel,
      },
      {
        name: "Unsaved changes (a dirty Close)",
        title: "Unsaved changes",
        buttons: ["Discard", "Keep editing"],
        safe: "Keep editing",
        copy: async () => {
          expect(await bodyText()).toContain("The editor has unsaved changes. Do you want to discard these or continue editing?");
        },
        open: async () => {
          await freshSession();
          await e.dragDoc([256, 256], [262, 258]);
          await e.btn("Close").click();
          await wait("Unsaved changes");
        },
        close: async () => {
          await pm.clickDialog("Discard");
          await e.page.waitForSelector(".editor-empty:not([hidden])");
        },
      },
      {
        name: "Sticker no longer exists (a gone origin's Close)",
        title: "Sticker no longer exists",
        buttons: ["Close anyway", "Keep editing"],
        safe: "Keep editing",
        copy: async () => {
          expect(await bodyText()).toContain(
            "The sticker this session was editing is no longer in the Library. Closing the editor discards this copy of the image.",
          );
        },
        open: async () => {
          // Cats loses one sticker per theme leg (this slot consumes it); three
          // exist. The Pack Manager screen remounts with whatever pack view it
          // held, so the slot navigates there itself instead of trusting it.
          await at("cats");
          const id = (await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Cats").id), null))[0];
          await e.editSticker(id);
          await pm.run((b, sid: number) => b.deleteSticker(sid), id);
          await e.btn("Close").click();
          await wait("Sticker no longer exists");
        },
        close: async () => {
          await pm.clickDialog("Close anyway");
          await e.page.waitForSelector(".editor-empty:not([hidden])");
        },
      },

      // ---- The Pack Manager's dialogs, over the sheet's mixed-state packs ----
      {
        name: "Edit sticker #1? (Edit / Replace… / Cancel)",
        title: "Edit sticker #1?",
        buttons: ["Edit", "Replace…", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("Edit opens this sticker in the Editor.");
        },
        open: async () => {
          await at("messy");
          const [id] = await messyIds();
          await pm.tile(id).click();
          await pm.settle(200);
          await pm.panelButton("Edit").click();
          await wait("Edit sticker #1?");
        },
        close: cancel,
      },
      {
        name: "Delete sticker #1?",
        title: "Delete sticker #1?",
        buttons: ["Delete sticker", "Cancel"],
        safe: "Cancel",
        open: async () => {
          await at("messy");
          const [id] = await messyIds();
          await pm.tile(id).click();
          await pm.settle(200);
          await pm.panelButton("Delete").click();
          await wait("Delete sticker #1?");
        },
        close: cancel,
      },
      {
        name: "Delete 2 stickers? (the bulk confirmation)",
        title: "Delete 2 stickers?",
        buttons: ["Delete 2 stickers", "Cancel"],
        safe: "Cancel",
        open: async () => {
          await at("messy");
          const ids = await messyIds();
          await pm.tile(ids[0]).click();
          await pm.tile(ids[1]).click({ modifiers: ["ControlOrMeta"] });
          await pm.settle(200);
          await pm.panelButton("Delete").click();
          await wait("Delete 2 stickers?");
        },
        close: async () => {
          await cancel();
          await e.page.keyboard.press("Escape"); // clear the selection
          await pm.settle(150);
        },
      },
      {
        name: "Send sticker #1 to pack (the picker, the Duplicate/Move checkbox)",
        title: "Send sticker #1 to pack",
        buttons: ["Send", "Cancel"],
        copy: async () => {
          expect(await bodyText()).toContain("Delete originals after sending");
        },
        open: async () => {
          await at("messy");
          const [id] = await messyIds();
          await pm.tile(id).click();
          await pm.settle(200);
          await pm.panelButton("Send to pack…").click();
          await wait("Send sticker #1 to pack");
        },
        close: cancel,
      },
      {
        name: "Not a valid sticker (Replace… with a bad file)",
        title: "Not a valid sticker",
        buttons: ["Open in editor", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("small.png is 64×48 px; one side must be exactly 512 px and the other at most 512 px.");
          expect(await bodyText()).toContain(
            "A sticker must be PNG or WEBP, one side exactly 512 px and the other at most 512 px, at most 512 KB. Open it in the Editor to make it one.",
          );
        },
        open: async () => {
          await at("messy");
          const [id] = await messyIds();
          await e.answerDialog(["C:\\fixtures\\small.png"]);
          await pm.tile(id).click();
          await pm.settle(200);
          await pm.panelButton("Replace…").click();
          await wait("Not a valid sticker");
        },
        close: cancel,
      },
      {
        name: "Not added (the rejected import files)",
        title: "Not added",
        buttons: ["Close"],
        safe: "Close",
        copy: async () => {
          expect(await bodyText()).toContain("small.png");
        },
        open: async () => {
          await at("messy");
          await e.answerDialog(["C:\\fixtures\\wide.png", "C:\\fixtures\\small.png"]);
          await pm.addImagesButton.click();
          await pm.showRejected.click(); // the click auto-waits for the notice's link
          await wait("Not added");
        },
        close: async () => {
          await pm.clickDialog("Close");
        },
      },
      {
        name: "Replace the thumbnail? (the thumbnail source question, Replace variant)",
        title: "Replace the thumbnail?",
        buttons: ["From a new image…", "From a copy of a sticker…", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("A thumbnail is a 100×100 PNG or WEBP image, made in the Editor.");
        },
        open: async () => {
          await at("messy");
          await pm.thumbTile.click();
          await pm.settle(250);
          await pm.panelButton("Replace…").click();
          await wait("Replace the thumbnail?");
        },
        close: cancel,
      },
      {
        name: "Copy which sticker? (the thumbnail's sticker pick)",
        title: "Copy which sticker?",
        buttons: ["Cancel"],
        safe: "Cancel",
        open: async () => {
          await at("messy");
          await pm.thumbTile.click();
          await pm.settle(250);
          await pm.panelButton("Replace…").click();
          await wait("Replace the thumbnail?");
          await pm.dialogButton("From a copy of a sticker…").click();
          await wait("Copy which sticker?");
        },
        close: cancel,
      },
      {
        name: "Delete thumbnail?",
        title: "Delete thumbnail?",
        buttons: ["Delete thumbnail", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("The thumbnail and its file are deleted permanently. The pack's stickers are kept.");
        },
        open: async () => {
          await at("messy");
          await pm.thumbTile.click();
          await pm.settle(250);
          await pm.panelButton("Delete").click();
          await wait("Delete thumbnail?");
        },
        close: cancel,
      },
      {
        name: "Go Live? (a clean Draft)",
        title: "Go Live?",
        buttons: ["Go Live", "Keep Draft"],
        safe: "Keep Draft",
        open: async () => {
          await at("cats");
          await pm.statusButton.click();
          await wait("Go Live?");
        },
        close: () => pm.clickDialog("Keep Draft"),
      },
      {
        name: "Create a thumbnail? (the source question, Create variant)",
        title: "Create a thumbnail?",
        buttons: ["From a new image…", "From a copy of a sticker…", "Cancel"],
        safe: "Cancel",
        open: async () => {
          await at("cats"); // Cats carries no thumbnail, so its panel offers Create…
          await pm.thumbTile.click();
          await pm.settle(250);
          await pm.panelButton("Create…").click();
          await wait("Create a thumbnail?");
        },
        close: cancel,
      },
      {
        name: "Revert to Draft? (a Live pack)",
        title: "Revert to Draft?",
        buttons: ["Make Draft", "Keep Live"],
        safe: "Keep Live",
        open: async () => {
          await at("birds");
          await pm.statusButton.click();
          await wait("Revert to Draft?");
        },
        close: () => pm.clickDialog("Keep Live"),
      },

      // ---- The Pack list's dialogs ----
      {
        name: "New pack",
        title: "New pack",
        buttons: ["Create", "Cancel"],
        copy: async () => {
          expect(await bodyText()).toContain("New packs start as Draft.");
        },
        open: async () => {
          await at("list");
          await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
          await wait("New pack");
        },
        close: cancel,
      },
      {
        name: "Delete this pack? (Dogs)",
        title: "Delete this pack?",
        buttons: ["Delete pack", "Cancel"],
        safe: "Cancel",
        open: async () => {
          await at("list");
          await pm.row("Dogs").locator('button:has-text("Delete")').click();
          await wait("Delete this pack?");
        },
        close: cancel,
      },

      // ---- Settings' dialog, and the Editor's thumbnail Save (it needs a session) ----
      {
        name: "Create fresh Library (the Settings confirmation)",
        title: "Create fresh Library",
        buttons: ["Create Library", "Cancel"],
        safe: "Cancel",
        copy: async () => {
          expect(await bodyText()).toContain("E:\\Packs\\New Library");
          expect(await bodyText()).toContain("The folder must be empty. Existing files are never migrated or reconstructed.");
        },
        open: async () => {
          await pm.showSettings();
          await e.answerDialog("E:\\Packs\\New Library");
          await pm.page.locator('button:has-text("Create fresh Library…")').click();
          await wait("Create fresh Library");
        },
        close: cancel,
      },
      {
        name: "Save thumbnail (the thumbnail session's save dialog)",
        title: "Save thumbnail",
        buttons: ["Save", "Cancel"],
        open: async () => {
          await at("cats");
          await e.openThumbnailSession(FIX.photo);
          await e.openSave("Save thumbnail");
        },
        close: async () => {
          await cancel();
          await e.btn("Close").click(); // a clean thumbnail session closes at once
          await e.page.waitForSelector(".editor-empty:not([hidden])");
        },
      },
    ];

    const view = await viewportBox(e);
    for (const theme of THEMES) {
      await pm.switchTheme(theme);
      for (const slot of DIALOGS) {
        await slot.open();
        const dlg = last();
        expect(await dlg.locator("h2").innerText(), `${theme}/${slot.name}: the title`).toBe(slot.title);
        expect(
          (await dlg.locator("[data-slot=dialog-footer] button").allInnerTexts()).map((t) => t.trim()),
          `${theme}/${slot.name}: the button order`,
        ).toEqual(slot.buttons);
        if (slot.safe) {
          // The dialog's focus effect lands just after its paint, so the end
          // state is waited for, never slept past.
          await pm.waitForFocusedLabel(slot.safe);
          expect(await pm.focusedLabel(), `${theme}/${slot.name}: the safe choice is focused`).toBe(slot.safe);
        }
        const dlgBox = await box(dlg);
        expect(inside(dlgBox, view), `${theme}/${slot.name}: the dialog is not clipped (${JSON.stringify(dlgBox)} vs ${JSON.stringify(view)})`).toBe(true);
        expect(await textContrast(e.page, "[data-slot=dialog-content] h2", { last: true }), `${theme}/${slot.name}: the title's contrast`).toBeGreaterThanOrEqual(4.5);
        expect(
          await textContrast(e.page, "[data-slot=dialog-content] .app-dialog-body", { last: true }),
          `${theme}/${slot.name}: the body text's contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        if (slot.copy) await slot.copy();
        await slot.close();
      }
    }
  },
  { timeout: 420_000 },
);

e2e("[S-11] the ready-to-go-live Upload… button, in both themes: fill, boundary and text contrast against the header, and the tooltip's own words and contrast", async (e) => {
  const pm = new Pm(e);
  await pm.showList();
  await pm.openByRowClick("Cats"); // the tab keeps this pack view open across the theme switches below
  for (const theme of THEMES) {
    await pm.switchTheme(theme);
    await e.tab("Pack Manager"); // the tab restores the open Cats view — nothing to re-navigate
    expect((await pm.uploadButton.getAttribute("class")) ?? "").toContain("tone-success");
    // The numbers: the label on its green fill.
    const on = await colors(e.page, ".pm-header-status button.tone-success");
    expect(contrast(on.color, on.background), `${theme}: the Upload… label on its green fill`).toBeGreaterThanOrEqual(4.5);
    // The success boundary against the real painted background behind the
    // control (the ancestor walk), composited before comparing.
    const edge = await propAgainst(e.page, ".pm-header-status button.tone-success", "border-color");
    expect(contrast(edge.value, edge.background), `${theme}: the success boundary against the header`).toBeGreaterThanOrEqual(3);
    // The colour is never the only signal: hovering reads the reason, and the
    // tooltip's own text clears WCAG AA on its fill.
    expect(await e.hoverTip(pm.uploadButton)).toBe("Upload… — Ready to go live: every sticker has its file and 1–20 emoji");
    expect(await textContrast(e.page, "[data-slot=tooltip-content]"), `${theme}: the tooltip's text`).toBeGreaterThanOrEqual(4.5);
  }
});
