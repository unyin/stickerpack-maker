// The screenshot sheet: every main screen and every dialog the app opens from
// its own controls, in both themes, at a fixed window size (1280x860), plus
// the Editor at its 1100px floor — one PNG per screen, a manifest of the
// EXPECTED shots, and one plain HTML contact sheet that embeds them.
// `bun run e2e:sheet`.
//
// It runs on the e2e harness (same Vite dev server, same in-page fake of the
// Tauri/Rust side: ADR-0011), so it needs no Windows, no real Library and no
// fixtures on disk: the fake's seed is the data on screen. It is NOT a test —
// the file does not match *.e2e.ts, so the suite's glob leaves it alone — but
// it checks itself: the schedule below declares every shot INDEPENDENTLY of
// what the tour captures, a manifest (manifest.json) is written from that
// declaration, and the run EXITS NON-ZERO on any page error, console error,
// failed step or shot that is missing (or unscheduled). A dialog the tour
// fails to open cannot slip through (S-12). Output (gitignored):
// tests/e2e/sheet-output/.
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { BASE_URL, REPO, closeApp, startHarness, stopHarness, type App } from "./harness/index";
import { Ed, FIX } from "./harness/editor";
import { Pm } from "./harness/pack-manager";

const OUT = join(REPO, "tests/e2e/sheet-output");
const WIDTH = 1280;
const HEIGHT = 860;
/** The Editor's floor (SPEC §2: its controls fit a 1100px window). */
const FLOOR_WIDTH = 1100;

const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

/** One declared shot: the screen or dialog's name and its label for the sheet. */
interface Slot {
  name: string;
  label: string;
  /** The Editor-floor variant: captured (and expected) at FLOOR_WIDTH. */
  floor?: boolean;
}

/**
 * The sheet's complete schedule, declared UP FRONT and independent of what
 * the tour captures: the manifest is built from this list, a captured shot
 * that is not in it fails the run, and so does a scheduled shot that never
 * landed on disk. Adding a dialog means adding its slot here AND its capture
 * step below; the manifest then keeps the two honest about each other.
 */
const SCHEDULE: readonly Slot[] = [
  { name: "settings", label: "Settings (a custom emoji font staged, with its error line)" },
  { name: "dialog-create-library", label: "Settings: Create fresh Library confirmation" },
  { name: "editor-empty", label: "Editor — empty" },
  { name: "editor-empty-1100", label: "Editor — empty at the 1100px floor", floor: true },
  { name: "dialog-image-too-large", label: "Editor: Image too large (the import cap question)" },
  { name: "editor-session", label: "Editor — an open image session" },
  { name: "editor-session-1100", label: "Editor — session at the 1100px floor", floor: true },
  { name: "dialog-save-sticker", label: "Editor: Save sticker dialog" },
  { name: "dialog-too-large-png", label: "Editor: Too large as PNG (the WEBP offer)" },
  { name: "dialog-too-large-webp", label: "Editor: Too large even as WEBP" },
  { name: "dialog-download-model", label: "Editor: Download the background removal model?" },
  { name: "dialog-dropped-image", label: "Editor: Dropped image dialog" },
  { name: "dialog-unsaved-changes", label: "Editor: Unsaved changes (Close with a dirty session)" },
  { name: "pack-list", label: "Pack list (mixed states)" },
  { name: "dialog-new-pack", label: "New pack dialog" },
  { name: "dialog-delete-pack", label: "Delete pack confirmation" },
  { name: "pack-view", label: "Pack view — a Missing sticker and emoji issues" },
  { name: "pack-view-reorder", label: "Pack view in Reorder mode" },
  { name: "dialog-edit-choice", label: "Edit sticker dialog (Edit / Replace… / Cancel)" },
  { name: "dialog-delete-sticker", label: "Delete sticker confirmation" },
  { name: "dialog-delete-stickers", label: "Delete several stickers confirmation" },
  { name: "dialog-send-to-pack", label: "Send to pack dialog" },
  { name: "dialog-go-live", label: "Go Live confirmation" },
  { name: "dialog-not-valid-sticker", label: "Not a valid sticker (Replace… with a bad file)" },
  { name: "upload-list", label: "Upload list over a 121-sticker Draft (both notes, a ten-emoji row)" },
  { name: "dialog-not-added", label: "Not added dialog (rejected import files)" },
  { name: "dialog-thumbnail-source", label: "Thumbnail source dialog (Replace the thumbnail?)" },
  { name: "dialog-thumbnail-pick", label: "Copy which sticker? dialog" },
  { name: "dialog-delete-thumbnail", label: "Delete thumbnail confirmation" },
  { name: "pack-view-ready", label: "Pack view — a clean Draft, ready to go live (green Upload…)" },
  { name: "dialog-create-thumbnail", label: "Thumbnail source dialog (Create a thumbnail?)" },
  { name: "dialog-sticker-gone", label: "Editor: Sticker no longer exists (a gone origin's Close)" },
  { name: "dialog-revert-to-draft", label: "Revert to Draft confirmation" },
  { name: "dialog-save-thumbnail", label: "Editor: Save thumbnail dialog" },
  { name: "first-run", label: "First-run screen (no Library yet)" },
];

interface Shot {
  file: string;
  label: string;
  theme: Theme;
  width: number;
  height: number;
}

const shots: Shot[] = [];

/** The manifest's expected entries, straight from the schedule — never from what was captured. */
function expectedShots(): Shot[] {
  return THEMES.flatMap((theme) =>
    SCHEDULE.map((slot) => ({
      file: `${theme}/${slot.name}.png`,
      label: slot.label,
      theme,
      width: slot.floor ? FLOOR_WIDTH : WIDTH,
      height: HEIGHT,
    })),
  );
}

/** A screen name, its label from the schedule, and the path it writes. */
async function shot(page: Page, theme: Theme, name: string): Promise<void> {
  const slot = SCHEDULE.find((s) => s.name === name);
  if (!slot) throw new Error(`unscheduled shot "${name}" — add it to SCHEDULE or fix the step's name`);
  const viewport = page.viewportSize() ?? { width: WIDTH, height: HEIGHT };
  const file = `${theme}/${name}.png`;
  // Two frames so a just-opened dialog, a re-render or a re-laid-out window has painted.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  await page.waitForTimeout(250);
  try {
    await page.screenshot({ path: join(OUT, file), animations: "disabled" });
  } catch (err) {
    problems.push(`${theme}: shot ${file} failed: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  shots.push({ file, label: slot.label, theme, width: viewport.width, height: viewport.height });
}

/** Resize the window, let the layout settle, run the shots, put the size back. */
async function atWidth(page: Page, width: number, run: () => Promise<void>): Promise<void> {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.waitForTimeout(350);
  await run();
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.waitForTimeout(350);
}

/** Packs whose state exercises the badges, the warn tones and the Missing rules. */
async function seed(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as any).__e2e !== undefined);
  await page.evaluate(() => (window as any).__e2e.ready);
  await page.evaluate(async () => {
    const b = (window as any).__e2e.backend;
    // The seed's pack: Cats, 3 clean Draft stickers.
    const dogs = await b.addPack("Dogs", "dogs", 2, "🐶");
    await b.addThumbnail(dogs);
    b.dropThumbnailFile(dogs); // a Thumbnail Missing badge in the list
    const birds = await b.addPack("Birds", "birds", 1, "🐦");
    await b.handle("set_pack_status", { packId: birds, status: "live" }); // a clean Live pack: no badge
    const big = await b.addBigPack("Big", "big", 121); // the over-limit badge, cheaply
    b.setEmoji(b.stickerIds(big)[0], "😀".repeat(10)); // a ten-emoji row for the Upload list shot
    // The pack view's mixed subject: present, Missing, and both emoji issues.
    const messy = await b.addPack("Messy", "messy", 4, "😀");
    const ids = b.stickerIds(messy);
    b.setEmoji(ids[1], "");
    b.setEmoji(ids[2], "😀".repeat(21));
    b.setEmoji(ids[3], "🎉🎉");
    b.dropStickerFile(ids[3]);
    await b.addThumbnail(messy);
  });
  await page.waitForTimeout(200);
}

/**
 * Run one dialog step; a failure is recorded and the tour goes on, so every
 * other shot is still taken and the manifest reports the missing one by name.
 * Esc twice clears whatever dialog state the failed step left behind.
 */
async function guarded(page: Page, what: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    problems.push(`${currentTheme}: step failed (${what}): ${err instanceof Error ? err.message : String(err)}`);
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300).catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(300).catch(() => {});
  }
}

/** The dialogs the app opens from its own controls, each shot then dismissed with Esc. Every step is guarded, so one broken dialog is reported and the rest are still taken. */
async function dialogsOnList(pm: Pm): Promise<void> {
  const g = (what: string, run: () => Promise<void>) => guarded(pm.page, what, run);
  await pm.showList();
  await g("dialog-new-pack", async () => {
    await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.dialog.locator('input[aria-label="Title"]').fill("My New Pack");
    await pm.settle(300);
    await shot(pm.page, currentTheme, "dialog-new-pack");
    await pm.clickDialog("Cancel");
  });

  await g("dialog-delete-pack", async () => {
    await pm.row("Dogs").locator('button:has-text("Delete")').click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-delete-pack");
    await pm.clickDialog("Cancel");
  });
}

async function dialogsOnPack(pm: Pm): Promise<void> {
  const g = (what: string, run: () => Promise<void>) => guarded(pm.page, what, run);
  const ids = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
  // Edit asks first: Edit / Replace… / Cancel.
  await g("dialog-edit-choice", async () => {
    await pm.tile(ids[0]).click();
    await pm.settle(200);
    await pm.panelButton("Edit").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-edit-choice");
    await pm.clickDialog("Cancel");
  });

  // One sticker's delete confirmation.
  await g("dialog-delete-sticker", async () => {
    await pm.tile(ids[0]).click();
    await pm.settle(200);
    await pm.panelButton("Delete").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-delete-sticker");
    await pm.clickDialog("Cancel");
  });

  // Two stickers: the bulk confirmation.
  await g("dialog-delete-stickers", async () => {
    await pm.tile(ids[0]).click();
    await pm.tile(ids[1]).click({ modifiers: ["Control"] });
    await pm.settle(200);
    await pm.panelButton("Delete").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-delete-stickers");
    await pm.clickDialog("Cancel");
    await pm.page.keyboard.press("Escape"); // clear the selection
  });

  // Send to pack: the picker, the Duplicate/Move checkbox.
  await g("dialog-send-to-pack", async () => {
    await pm.tile(ids[0]).click();
    await pm.settle(200);
    await pm.panelButton("Send to pack…").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(300);
    await shot(pm.page, currentTheme, "dialog-send-to-pack");
    await pm.clickDialog("Cancel");
  });

  // Go Live: the pack is a Draft.
  await g("dialog-go-live", async () => {
    await pm.statusButton.click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-go-live");
    await pm.clickDialog("Keep Draft");
  });

  // Replace… with a file that is not a valid sticker: the hard block.
  await g("dialog-not-valid-sticker", async () => {
    await pm.e.answerDialog(["C:\\fixtures\\small.png"]);
    await pm.tile(ids[0]).click();
    await pm.settle(200);
    await pm.panelButton("Replace…").click();
    await pm.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Not a valid sticker')");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-not-valid-sticker");
    await pm.clickDialog("Cancel");
  });

  // The Upload list over the 121-sticker Draft: both notes and a ten-emoji row.
  await g("upload-list", async () => {
    await pm.backToList();
    await pm.openByRowClick("Big");
    await pm.openUploadList();
    await shot(pm.page, currentTheme, "upload-list");
    await pm.clickDialog("Close");
  });

  await g("open Messy again", async () => {
    await pm.backToList();
    await pm.openByRowClick("Messy");
  });

  // Add images… with one rejected file: the notice, then the "Not added" list.
  await g("dialog-not-added", async () => {
    await pm.e.answerDialog(["C:\\fixtures\\wide.png", "C:\\fixtures\\small.png"]);
    await pm.addImagesButton.click();
    await pm.settle(700);
    await pm.showRejected.click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-not-added");
    await pm.clickDialog("Close");
  });

  // The thumbnail slot (Messy has one): the source question, the sticker pick, the delete confirmation.
  await g("dialog-thumbnail-source", async () => {
    await pm.thumbTile.click();
    await pm.settle(250);
    await pm.panelButton("Replace…").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-thumbnail-source");
    await pm.dialogButton("From a copy of a sticker").click();
    await pm.settle(400);
    await shot(pm.page, currentTheme, "dialog-thumbnail-pick");
    await pm.clickDialog("Cancel");
  });

  await g("dialog-delete-thumbnail", async () => {
    await pm.panelButton("Delete").click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(pm.page, currentTheme, "dialog-delete-thumbnail");
    await pm.clickDialog("Cancel");
  });
}

/** The Editor's own dialogs over the open session: Save, the size refusals, the model question, the drop question, the dirty Close. Every step guarded. */
async function editorDialogs(e: Ed, pm: Pm): Promise<void> {
  const page = pm.page;
  const g = (what: string, run: () => Promise<void>) => guarded(page, what, run);
  const dialog = page.locator("[data-slot=dialog-content]").last();

  await g("dialog-save-sticker", async () => {
    await e.openSave();
    await e.pickPack("Cats");
    await shot(page, currentTheme, "dialog-save-sticker");
  });

  // A PNG over the cap: the WEBP offer.
  await g("dialog-too-large-png", async () => {
    await e.setSizes({ png: [600 * 1024] });
    await e.pressSave();
    await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
    await pm.settle(250);
    await shot(page, currentTheme, "dialog-too-large-png");
    await dialog.locator("button:has-text('Cancel')").click();
    await pm.settle(300);
    await page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Cancel')").first().click();
    await pm.settle(300);
  });

  // PNG and WEBP both over it: the give-up question.
  await g("dialog-too-large-webp", async () => {
    await e.setSizes({ png: [600 * 1024], webp: [700 * 1024] });
    await e.openSave();
    await e.pickPack("Cats");
    await e.pressSave();
    await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
    await dialog.locator("button:has-text('Save as WEBP')").click();
    await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large even as WEBP')");
    await pm.settle(250);
    await shot(page, currentTheme, "dialog-too-large-webp");
    await dialog.locator("button:has-text('Maybe I can fix it')").click();
    await pm.settle(300);
    await e.setSizes({});
  });

  // Remove background with the model not yet downloaded: the download question.
  await g("dialog-download-model", async () => {
    await e.backend((b) => void (b.backgroundModel.downloaded = false));
    await e.toolTab("Paint");
    await e.btn("Remove background").click();
    await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Download the background removal model?')");
    await pm.settle(250);
    await shot(page, currentTheme, "dialog-download-model");
    await dialog.locator("button:has-text('Cancel')").click();
    await pm.settle(300);
    await e.backend((b) => void (b.backgroundModel.downloaded = true));
    await e.toolTab("Select");
  });

  // A file dropped onto the open session.
  await g("dialog-dropped-image", async () => {
    await page.evaluate(() =>
      (window as any).__e2e.emit("tauri://drag-drop", { paths: ["C:\\fixtures\\small.png"], position: { x: 400, y: 300 } }),
    );
    await page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(page, currentTheme, "dialog-dropped-image");
    await dialog.locator("button:has-text('Cancel')").click();
    await pm.settle(250);
  });

  // A dirty Close: the unsaved-changes question, then Discard.
  await g("dialog-unsaved-changes", async () => {
    await e.dragDoc([256, 256], [262, 258]);
    await e.btn("Close").click();
    await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Unsaved changes')");
    await pm.settle(250);
    await shot(page, currentTheme, "dialog-unsaved-changes");
    await dialog.locator("button:has-text('Discard')").click();
    await page.waitForSelector(".editor-empty:not([hidden])");
    await pm.settle(300);
  });
}

/** The thumbnail's own Save dialog needs a Thumbnail-mode session, so it gets a page of its own. */
async function thumbnailSave(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  page.on("pageerror", (err) => problems.push(`${currentTheme}: pageerror: ${err.message}`));
  try {
    await page.goto(BASE_URL);
    await page.waitForFunction(() => (window as any).__e2e !== undefined);
    await page.evaluate(() => (window as any).__e2e.ready);
    const e = new Ed({ page, errors: [] });
    const pm = new Pm(e);
    await e.openPack("Cats");
    await e.openThumbnailSession(FIX.photo);
    await e.btn("Fit in 100").click();
    await pm.settle(300);
    await e.openSave("Save thumbnail");
    await shot(page, currentTheme, "dialog-save-thumbnail");
  } finally {
    await page.close();
  }
}

/** The first-run screen, on a page of its own (it has no tabs and no Library). The context's own stored theme applies. */
async function firstRun(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`${currentTheme}: pageerror: ${e.message}`));
  try {
    await page.goto(`${BASE_URL}?library=unconfigured`);
    await page.waitForSelector(".first-run");
    await page.waitForTimeout(400);
    await shot(page, currentTheme, "first-run");
  } finally {
    await page.close();
  }
}

let currentTheme: Theme = "light";

/** Errors the app logged while a screen was rendered, steps that failed, shots that went missing: any of them fails the run. */
const problems: string[] = [];

/** One page load, one theme, every screen and dialog. */
async function tour(browser: Browser, theme: Theme): Promise<void> {
  currentTheme = theme;
  // A fresh context per theme: the theme preference lives in localStorage, and
  // the fake's Library is re-seeded per page, so nothing carries over.
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  const app: App = { page, errors };
  try {
    await page.goto(BASE_URL);
    await seed(page);
    const e = new Ed(app);
    const pm = new Pm(e);

    // The theme comes from the app's own Appearance select, never a stylesheet hook.
    await pm.showSettings();
    await pm.themeSelect.selectOption(theme);
    await pm.settle(300);
    const applied = await pm.theme();
    if (applied !== theme) throw new Error(`the app resolved the theme to ${applied}, not ${theme}`);

    // Stage the Emoji font card's Custom style (the "Using:" row) and its
    // error line (a refused re-pick), so the shot shows both (S-08).
    await pm.run(async (b) => b.addFontFile("C:\\fixtures\\emoji.ttf"), null);
    await e.answerDialog("C:\\fixtures\\emoji.ttf");
    await pm.emojiSelect.selectOption("custom");
    await pm.settle(600);
    await e.answerDialog("C:\\fixtures\\notes.txt");
    await pm.page.locator('.card button:has-text("Choose another file…")').click();
    await pm.settle(600);
    await shot(page, theme, "settings");
    await pm.emojiSelect.selectOption("android");
    await pm.settle(300);
    await e.answerDialog("E:\\Packs\\New Library");
    await guarded(page, "dialog-create-library", async () => {
      await pm.page.locator('.card button:has-text("Create fresh Library…")').click();
      await pm.page.waitForSelector("[data-slot=dialog-content]");
      await pm.settle(250);
      await shot(page, theme, "dialog-create-library");
      await pm.clickDialog("Cancel");
    });
    await e.tab("Editor");

    await shot(page, theme, "editor-empty");
    await atWidth(page, FLOOR_WIDTH, () => shot(page, theme, "editor-empty-1100"));

    // The import cap question, on the empty Editor.
    await e.answerDialog(FIX.huge);
    await guarded(page, "dialog-image-too-large", async () => {
      await page.locator(".editor-empty:not([hidden]) button.primary").click();
      await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Image too large')");
      await pm.settle(250);
      await shot(page, theme, "dialog-image-too-large");
      await page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Cancel')").click();
      await pm.settle(300);
    });

    // An open image session (a real file through the mocked picker).
    await e.openImage(FIX.photo);
    await shot(page, theme, "editor-session");
    await atWidth(page, FLOOR_WIDTH, () => shot(page, theme, "editor-session-1100"));

    await editorDialogs(e, pm);

    await pm.showList();
    await shot(page, theme, "pack-list");
    await dialogsOnList(pm);

    await pm.openByRowClick("Messy");
    await shot(page, theme, "pack-view");
    await pm.reorderButton.click();
    await pm.settle(300);
    await shot(page, theme, "pack-view-reorder");
    await pm.page.keyboard.press("Escape");
    await pm.settle(300);
    await dialogsOnPack(pm);

    // Cats: a clean Draft, so its header's Upload… carries the ready-to-go-live green.
    await pm.backToList();
    await pm.openByRowClick("Cats");
    await shot(page, theme, "pack-view-ready");
    // No thumbnail yet: the Create variant of the thumbnail source question.
    await pm.thumbTile.click();
    await pm.settle(250);
    await guarded(page, "dialog-create-thumbnail", async () => {
      await pm.panelButton("Create…").click();
      await pm.page.waitForSelector("[data-slot=dialog-content]");
      await pm.settle(250);
      await shot(page, theme, "dialog-create-thumbnail");
      await pm.clickDialog("Cancel");
    });

    // A gone origin's Close: edit a sticker, delete it behind the app's back, then Close.
    await guarded(page, "edit sticker for the gone-origin dialog", async () => {
      const id = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Cats").id)[0], null);
      await pm.tile(id).click();
      await pm.settle(200);
      await pm.panelButton("Edit").click();
      await pm.page.waitForSelector("[data-slot=dialog-content]");
      await pm.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Edit')").click();
      await pm.page.waitForSelector(".editor-workspace:not([hidden])");
      await pm.settle(300);
      await pm.run((b, sid: number) => b.deleteSticker(sid), id);
      await e.btn("Close").click();
      await pm.page.waitForSelector("[data-slot=dialog-content] h2:has-text('Sticker no longer exists')");
      await pm.settle(250);
      await shot(page, theme, "dialog-sticker-gone");
      await pm.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('Close anyway')").click();
      await pm.page.waitForSelector(".editor-empty:not([hidden])");
      await pm.settle(300);
    });

    // A Live pack: Revert to Draft.
    await e.tab("Pack Manager");
    if ((await page.locator(".pm-list").count()) === 0) await pm.backToList(); // the tab restores the open pack view
    await pm.openByRowClick("Birds");
    await guarded(page, "dialog-revert-to-draft", async () => {
      await pm.statusButton.click();
      await pm.page.waitForSelector("[data-slot=dialog-content]");
      await pm.settle(250);
      await shot(page, theme, "dialog-revert-to-draft");
      await pm.clickDialog("Keep Live");
    });

    await thumbnailSave(context);
    await firstRun(context);
  } finally {
    for (const err of errors) problems.push(`${theme}: ${err}`);
    await closeApp(app).catch(() => {});
    await context.close().catch(() => {});
  }
}

/** The plain contact sheet: no server, no scripts, every PNG embedded by relative path. */
function contactSheet(): string {
  const groups = THEMES.map((theme) => {
    const cards = shots
      .filter((s) => s.theme === theme)
      .map(
        (s) => `      <figure>
        <a href="${s.file}"><img src="${s.file}" alt="${s.label}"></a>
        <figcaption><strong>${s.label}</strong><br>${s.theme} theme &middot; ${s.width}&times;${s.height}</figcaption>
      </figure>`,
      )
      .join("\n");
    return `  <h2>${theme === "light" ? "Light" : "Dark"} theme</h2>\n  <div class="grid">\n${cards}\n  </div>`;
  }).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Stickerpack Maker — screenshot sheet</title>
<style>
  body { margin: 0; padding: 24px 28px 48px; background: #1b1d21; color: #e7e9ee;
         font: 14px/1.45 "Segoe UI", system-ui, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 28px 0 10px; text-transform: uppercase; letter-spacing: .08em; color: #a9b0bd; }
  p.note { margin: 0 0 8px; color: #a9b0bd; max-width: 78ch; }
  code { background: #26292e; padding: 1px 5px; border-radius: 4px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 18px; }
  figure { margin: 0; background: #24272c; border: 1px solid #34383f; border-radius: 8px; overflow: hidden; }
  figure img { display: block; width: 100%; height: auto; background: #000; }
  figcaption { padding: 8px 10px 10px; font-size: 12px; color: #c8cdd6; }
  figcaption strong { color: #fff; font-weight: 600; }
</style>
</head>
<body>
<h1>Stickerpack Maker — screenshot sheet</h1>
<p class="note">Every main screen and every dialog the app opens from its own controls, in both themes, rendered at
${WIDTH}&times;${HEIGHT} (plus the Editor at its ${FLOOR_WIDTH}px floor). Generated by <code>bun run e2e:sheet</code>:
a real headless Chromium, the app's own Vite dev server, and the e2e harness's in-page fake of the Tauri/Rust backend
(ADR-0011) — <strong>a fake backend supplied all the data on screen</strong>, so judge looks, contrast and spacing here,
never behaviour. The run fails (and says so) on any app error or any shot missing from the schedule's manifest
(<code>manifest.json</code>, built from the declared schedule, not from what was captured). Resize the browser or open
a PNG on its own to inspect it.</p>
<p class="note">${shots.length} screenshots, ${new Date().toISOString()}.</p>
${groups}
</body>
</html>
`;
}

async function main(): Promise<void> {
  // A live server on the port is not ours to kill: say so and stop.
  const busy = await fetch(BASE_URL)
    .then(() => true)
    .catch(() => false);
  if (busy) {
    console.error(`e2e:sheet: something is already serving ${BASE_URL}. Stop that run (a suite, or another sheet) or set E2E_PORT to a free port.`);
    process.exit(1);
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const started = Date.now();
  const browser = await startHarness();
  try {
    for (const theme of THEMES) await tour(browser, theme);
  } finally {
    await stopHarness().catch(() => {});
  }

  // The manifest: the EXPECTED shots straight from the schedule, plus what was
  // really captured. A scheduled shot that never landed on disk (or landed
  // empty) fails the run — the pairing S-12 asks for is checked, not counted.
  const expected = expectedShots();
  const captured = new Set(shots.map((s) => s.file));
  for (const shot of expected) {
    if (!captured.has(shot.file)) {
      problems.push(`missing shot: ${shot.file} (${shot.label}) was never captured`);
      continue;
    }
    const size = statSync(join(OUT, shot.file), { throwIfNoEntry: false })?.size ?? 0;
    if (size === 0) problems.push(`empty shot: ${shot.file} (${shot.label}) is 0 bytes on disk`);
  }
  writeFileSync(
    join(OUT, "manifest.json"),
    JSON.stringify({ generated: new Date().toISOString(), expected, captured: shots }, null, 2),
    "utf8",
  );
  writeFileSync(join(OUT, "index.html"), contactSheet(), "utf8");

  if (problems.length) {
    console.error(`e2e:sheet: ${problems.length} problem(s); the sheet is broken:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`e2e:sheet: ${shots.length} PNGs (${expected.length} expected) in ${Math.round((Date.now() - started) / 1000)} s`);
  console.log(`e2e:sheet: manifest — ${join(OUT, "manifest.json")}`);
  console.log(`e2e:sheet: contact sheet — ${join(OUT, "index.html")}`);
  process.exit(0);
}

void main().catch((err) => {
  console.error(err);
  void stopHarness().finally(() => process.exit(1));
});
