// The screenshot sheet: every main screen and every in-app dialog, in both
// themes, at a fixed window size (1280x860), plus the Editor at its 1100px
// floor — one PNG per screen, then one plain HTML contact sheet that embeds
// them. `bun run e2e:sheet`.
//
// It runs on the e2e harness (same Vite dev server, same in-page fake of the
// Tauri/Rust side: ADR-0011), so it needs no Windows, no real Library and no
// fixtures on disk: the fake's seed is the data on screen. It is NOT a test —
// the file does not match *.e2e.ts, so the suite's glob leaves it alone — and
// it asserts nothing. Output (gitignored): tests/e2e/sheet-output/.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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

interface Shot {
  file: string;
  label: string;
  theme: Theme;
  width: number;
  height: number;
}

const shots: Shot[] = [];

/** A screen name, its label for the sheet, and the path it writes. */
async function shot(page: Page, theme: Theme, name: string, label: string): Promise<void> {
  const viewport = page.viewportSize() ?? { width: WIDTH, height: HEIGHT };
  const file = `${theme}/${name}.png`;
  // Two frames so a just-opened dialog, a re-render or a re-laid-out window has painted.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(OUT, file), animations: "disabled" });
  shots.push({ file, label, theme, width: viewport.width, height: viewport.height });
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
    await b.addBigPack("Big", "big", 121); // the over-limit badge, cheaply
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

/** The dialogs the app opens from its own controls, each shot then dismissed with Esc. */
async function dialogsOnList(pm: Pm): Promise<void> {
  await pm.showList();
  await pm.page.locator('section.pm-list button:has-text("New pack…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.dialog.locator('input[aria-label="Title"]').fill("My New Pack");
  await pm.settle(300);
  await shot(pm.page, currentTheme, "dialog-new-pack", "New pack dialog");
  await pm.clickDialog("Cancel");

  await pm.row("Dogs").locator('button:has-text("Delete")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-delete-pack", "Delete pack confirmation");
  await pm.clickDialog("Cancel");
}

async function dialogsOnPack(pm: Pm): Promise<void> {
  const ids = await pm.run((b) => b.stickerIds(b.packs.find((p: any) => p.title === "Messy").id), null);
  // Edit asks first: Edit / Replace… / Cancel.
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  await pm.panelButton("Edit").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-edit-choice", "Edit sticker dialog (Edit / Replace… / Cancel)");
  await pm.clickDialog("Cancel");

  // One sticker's delete confirmation.
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-delete-sticker", "Delete sticker confirmation");
  await pm.clickDialog("Cancel");

  // Two stickers: the bulk confirmation.
  await pm.tile(ids[0]).click();
  await pm.tile(ids[1]).click({ modifiers: ["Control"] });
  await pm.settle(200);
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-delete-stickers", "Delete several stickers confirmation");
  await pm.clickDialog("Cancel");
  await pm.page.keyboard.press("Escape"); // clear the selection

  // Send to pack: the picker, the Duplicate/Move checkbox.
  await pm.tile(ids[0]).click();
  await pm.settle(200);
  await pm.panelButton("Send to pack…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(300);
  await shot(pm.page, currentTheme, "dialog-send-to-pack", "Send to pack dialog");
  await pm.clickDialog("Cancel");

  // Go Live: the pack is a Draft.
  await pm.statusButton.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-go-live", "Go Live confirmation");
  await pm.clickDialog("Keep Draft");

  // The Upload list over the mixed pack.
  await pm.openUploadList();
  await shot(pm.page, currentTheme, "upload-list", "Upload list dialog");
  await pm.clickDialog("Close");

  // Add images… with one rejected file: the notice, then the "Not added" list.
  await pm.e.answerDialog(["C:\\fixtures\\wide.png", "C:\\fixtures\\small.png"]);
  await pm.addImagesButton.click();
  await pm.settle(700);
  await pm.showRejected.click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-not-added", "Not added dialog (rejected import files)");
  await pm.clickDialog("Close");

  // The thumbnail slot (Messy has one): the source question, the sticker pick, the delete confirmation.
  await pm.thumbTile.click();
  await pm.settle(250);
  await pm.panelButton("Replace…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-thumbnail-source", "Thumbnail source dialog (Replace the thumbnail?)");
  await pm.dialogButton("From a copy of a sticker").click();
  await pm.settle(400);
  await shot(pm.page, currentTheme, "dialog-thumbnail-pick", "Copy which sticker? dialog");
  await pm.clickDialog("Cancel");
  await pm.panelButton("Delete").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(pm.page, currentTheme, "dialog-delete-thumbnail", "Delete thumbnail confirmation");
  await pm.clickDialog("Cancel");
}

/** The Editor's own dialogs over the open session: Save, the two size refusals, the drop question. */
async function editorDialogs(e: Ed, pm: Pm): Promise<void> {
  const page = pm.page;
  const dialog = page.locator("[data-slot=dialog-content]").last();

  await e.openSave();
  await e.pickPack("Cats");
  await shot(page, currentTheme, "dialog-save-sticker", "Editor: Save sticker dialog");
  // A PNG over the cap, then WEBP over it too: the offer, then the give-up question.
  await e.setSizes({ png: [600 * 1024], webp: [700 * 1024] });
  await e.pressSave();
  await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large as PNG')");
  await dialog.locator("button:has-text('Save as WEBP')").click();
  await page.waitForSelector("[data-slot=dialog-content] h2:has-text('Too large even as WEBP')");
  await pm.settle(250);
  await shot(page, currentTheme, "dialog-too-large-webp", "Editor: Too large even as WEBP");
  await dialog.locator("button:has-text('Maybe I can fix it')").click();
  await pm.settle(300);
  await e.setSizes({});

  // A file dropped onto the open session.
  await page.evaluate(() =>
    (window as any).__e2e.emit("tauri://drag-drop", { paths: ["C:\\fixtures\\small.png"], position: { x: 400, y: 300 } }),
  );
  await page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await shot(page, currentTheme, "dialog-dropped-image", "Editor: Dropped image dialog");
  await dialog.locator("button:has-text('Cancel')").click();
  await pm.settle(250);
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
    await shot(page, currentTheme, "dialog-save-thumbnail", "Editor: Save thumbnail dialog");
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
    await shot(page, currentTheme, "first-run", "First-run screen (no Library yet)");
  } finally {
    await page.close();
  }
}

let currentTheme: Theme = "light";

/** Errors the app logged while a screen was rendered: a shot of a crashed screen is a broken sheet, so they are reported. */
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
    await shot(page, theme, "settings", "Settings");
    await e.answerDialog("E:\\Packs\\New Library");
    await pm.page.locator('.card button:has-text("Create fresh Library…")').click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(page, theme, "dialog-create-library", "Settings: Create fresh Library confirmation");
    await pm.clickDialog("Cancel");
    await e.tab("Editor");

    await shot(page, theme, "editor-empty", "Editor — empty");
    await atWidth(page, FLOOR_WIDTH, () => shot(page, theme, "editor-empty-1100", "Editor — empty at the 1100px floor"));

    // An open image session (a real file through the mocked picker).
    await e.openImage(FIX.photo);
    await shot(page, theme, "editor-session", "Editor — an open image session");
    await atWidth(page, FLOOR_WIDTH, () => shot(page, theme, "editor-session-1100", "Editor — session at the 1100px floor"));

    await editorDialogs(e, pm);

    await pm.showList();
    await shot(page, theme, "pack-list", "Pack list (mixed states)");
    await dialogsOnList(pm);

    await pm.openByRowClick("Messy");
    await shot(page, theme, "pack-view", "Pack view — a Missing sticker and emoji issues");
    await pm.reorderButton.click();
    await pm.settle(300);
    await shot(page, theme, "pack-view-reorder", "Pack view in Reorder mode");
    await pm.page.keyboard.press("Escape");
    await pm.settle(300);
    await dialogsOnPack(pm);

    // Cats: a clean Draft, so its header's Upload… carries the ready-to-go-live green.
    await pm.backToList();
    await pm.openByRowClick("Cats");
    await shot(page, theme, "pack-view-ready", "Pack view — a clean Draft, ready to go live (green Upload…)");

    // A Live pack: Revert to Draft.
    await pm.backToList();
    await pm.openByRowClick("Birds");
    await pm.statusButton.click();
    await pm.page.waitForSelector("[data-slot=dialog-content]");
    await pm.settle(250);
    await shot(page, theme, "dialog-revert-to-draft", "Revert to Draft confirmation");
    await pm.clickDialog("Keep Live");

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
<p class="note">Every main screen and every in-app dialog, in both themes, rendered at ${WIDTH}&times;${HEIGHT}
(plus the Editor at its ${FLOOR_WIDTH}px floor). Generated by <code>bun run e2e:sheet</code>:
a real headless Chromium, the app's own Vite dev server, and the e2e harness's in-page fake of the
Tauri/Rust backend (ADR-0011) — <strong>a fake backend supplied all the data on screen</strong>, so judge
looks, contrast and spacing here, never behaviour. Resize the browser or open a PNG on its own to inspect it.</p>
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
    writeFileSync(join(OUT, "index.html"), contactSheet(), "utf8");
  } finally {
    await stopHarness().catch(() => {});
  }
  if (problems.length) {
    console.warn(`e2e:sheet: the app logged ${problems.length} error(s) while rendering; a screenshot may be broken:\n  ${problems.join("\n  ")}`);
  }
  console.log(`e2e:sheet: ${shots.length} PNGs in ${Math.round((Date.now() - started) / 1000)} s`);
  console.log(`e2e:sheet: contact sheet — ${join(OUT, "index.html")}`);
  process.exit(0);
}

void main().catch((err) => {
  console.error(err);
  void stopHarness().finally(() => process.exit(1));
});
