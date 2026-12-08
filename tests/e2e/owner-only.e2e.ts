// Checklist item 5 is owner-only (Windows system menu and AltGr). The in-page half of the contract is checked
// here as a bonus; it does NOT replace the owner's check, which is about what Windows does with the key.
import { expect, test } from "bun:test";
import { e2e } from "./harness/test";
import { FIX } from "./harness/editor";
import { Pm } from "./harness/pack-manager";
import { ACTIVE_TAB, BASE_URL } from "./harness/index";

test.skip("[#5] Alt press/release does not flip zoom or open the system menu; AltGr still types (OWNER-ONLY: needs Windows)", () => {});

e2e("[#5 bonus] the Editor marks a bare Alt keydown/keyup as handled while a session is open, and leaves it alone in a text field", async (e) => {
  const alt = (type: "keydown" | "keyup", target: "body" | "emoji") =>
    e.page.evaluate(
      ([t, w]) => {
        const el = w === "emoji" ? (document.querySelector("textarea.editor-emoji-input") as HTMLElement) : document.body;
        const ev = new KeyboardEvent(t, { key: "Alt", altKey: true, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        return ev.defaultPrevented;
      },
      [type, target] as const,
    );
  // no session: untouched
  expect(await alt("keydown", "body")).toBe(false);
  await e.openImage(FIX.photo);
  expect(await alt("keydown", "body")).toBe(true);
  expect(await alt("keyup", "body")).toBe(true);
  await e.layerTab("Emoji");
  expect(await alt("keydown", "emoji"), "a text field keeps the default (AltGr types there)").toBe(false);
});

e2e("[O-01] Alt+wheel still zooms the stage around the pointer (the Alt handling leaves the wheel alone)", async (e) => {
  await e.openImage(FIX.photo);
  // Real input end to end: Alt is held and released through the real keyboard
  // (the keydown the Editor marks handled, #5 bonus's path) and the wheel notch
  // comes through the real mouse input pipeline, so the stage's onWheel runs
  // the handler path the owner's hardware takes.
  const r = await e.canvasRect();
  const x = Math.round(r.x + r.width * 0.6);
  const y = Math.round(r.y + r.height * 0.6);
  await e.page.mouse.move(x, y);
  await e.page.keyboard.down("Alt");
  const before = await e.view();
  await e.page.mouse.wheel(0, -120);
  const after = await e.view();
  await e.page.keyboard.up("Alt");
  expect(after.scale, "Alt+wheel zooms in").toBeGreaterThan(before.scale);
  // The document point under the pointer stays under it (zoomAround's
  // anchor); the tolerance is the stage origin's whole-pixel rounding.
  const anchor = (v: { scale: number; x: number; y: number }) => ({ x: (x - r.x - v.x) / v.scale, y: (y - r.y - v.y) / v.scale });
  const a = anchor(after);
  const b = anchor(before);
  expect(Math.abs(a.x - b.x), "the anchor point stays put (x)").toBeLessThanOrEqual(1);
  expect(Math.abs(a.y - b.y), "the anchor point stays put (y)").toBeLessThanOrEqual(1);
});

// ---- The automatable halves of the Owner-only (O-xx) lines ----
// What a headless run through the e2e harness CAN answer about each O line:
// the commands' arguments in the fake's call log, the wiring the app owns,
// and the DOM state that follows. The native half (the OS dialogs, Explorer,
// Telegram, the Windows title bar) stays owner-only; the report lists both
// halves per line. The ids and shapes mirror the Rust sources cited inline.

/** Every recorded `plugin:dialog|open`/`plugin:dialog|save` call's options. */
const dialogOpens = (e: import("./harness/editor").Ed) =>
  e.backend((b) => b.calls.filter((c: any) => c.cmd === "plugin:dialog|open").map((c: any) => c.info.options));

e2e("[O-08] every native picker asks the dialog plugin for the right filters, multiplicity, folder mode and start path", async (e) => {
  const pm = new Pm(e);
  // The Editor's Open image (single, image formats).
  await e.answerDialog(FIX.photo);
  await e.page.locator(".editor-empty:not([hidden]) button").click();
  await e.page.waitForSelector(".editor-workspace:not([hidden])");
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");

  // A pack's Add images… (multiple) and Replace… (single): sticker files only.
  await e.openPack("Cats");
  await pm.addImagesButton.click(); // no queued answer: the picker cancels
  await pm.settle(300);
  const tile = (await pm.run((b) => b.stickerIds(b.packs[0].id), null))[0];
  await pm.tile(tile).click();
  await pm.settle(200);
  await pm.panelButton("Replace…").click();
  await pm.settle(300);
  // The thumbnail's "From a new image…".
  await pm.thumbTile.click();
  await pm.settle(250);
  await pm.panelButton("Create…").click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await e.answerDialog(null);
  await pm.page.locator("[data-slot=dialog-content]").last().locator("button:has-text('From a new image…')").click();
  await pm.settle(300);

  // Settings: the emoji font picker, the re-point picker (a FILE picker that
  // starts at the current Library, never a folder picker), Create fresh.
  await pm.showSettings();
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(400);
  await pm.emojiSelect.selectOption("android");
  await pm.settle(300);
  await pm.page.locator('button:has-text("Re-point to another Library…")').click();
  await pm.settle(400);
  // The Create fresh flow asks for a folder FIRST, then confirms it: answer
  // the picker, so the confirm really opens, read it, then Cancel it.
  await e.answerDialog("E:\\Packs\\New Library");
  await pm.page.locator('button:has-text("Create fresh Library…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  expect(await pm.dialogTitle()).toBe("Create fresh Library");
  expect(await pm.dialogText()).toContain("E:\\Packs\\New Library");
  await pm.clickDialog("Cancel");
  await pm.settle(300);

  // First run: the Library folder picker (a DIRECTORY picker). The goto is a
  // fresh page, so its call log is its own; capture the seven before it.
  const opens = await dialogOpens(e);
  expect(opens.length, "one recorded open per picker: Editor, Add images, Replace, thumbnail, font, re-point, create").toBe(7);
  await e.page.goto(`${BASE_URL}?library=unconfigured`);
  await e.page.waitForSelector(".first-run");
  await e.page.locator('.first-run button:has-text("Choose folder…")').click();
  await e.settle(400);
  const [firstRun] = await dialogOpens(e);
  expect(firstRun).toMatchObject({ directory: true, multiple: false, defaultPath: "C:\\Users\\owner\\Documents\\Stickerpack Library" });
  const [openImage, addImages, replace, thumb, font, repoint, create] = opens;
  expect(openImage).toMatchObject({ directory: false, multiple: false, title: "Choose an image to edit" });
  expect(openImage.filters).toEqual([{ name: "Images", extensions: ["jpg", "jpeg", "jfif", "png", "webp"] }]);
  expect(openImage.defaultPath, "the Editor's Open image passes no start path by design (editor/api.ts pickImageFile)").toBeUndefined();
  expect(addImages).toMatchObject({ directory: false, multiple: true, title: "Add stickers to this pack" });
  expect(addImages.filters).toEqual([{ name: "Images", extensions: ["jpg", "jpeg", "jfif", "png", "webp"] }]);
  expect(addImages.defaultPath, "Add images… passes no start path by design (pack-manager/api.ts pickStickerFiles)").toBeUndefined();
  expect(replace).toMatchObject({ directory: false, multiple: false, title: "Replace sticker #1" });
  expect(replace.filters).toEqual([{ name: "Images", extensions: ["jpg", "jpeg", "jfif", "png", "webp"] }]);
  expect(replace.defaultPath, "Replace… passes no start path by design (pack-manager/api.ts pickStickerFiles)").toBeUndefined();
  expect(thumb).toMatchObject({ directory: false, multiple: false, title: "Choose an image for the thumbnail" });
  expect(thumb.filters).toEqual([{ name: "Images", extensions: ["jpg", "jpeg", "jfif", "png", "webp"] }]);
  expect(thumb.defaultPath, "the thumbnail's From a new image… passes no start path by design (pack-view.tsx pickImageFile)").toBeUndefined();
  expect(font).toMatchObject({ directory: false, multiple: false, title: "Choose an emoji font file" });
  expect(font.filters).toEqual([{ name: "Font file", extensions: ["ttf", "otf", "woff2"] }]);
  expect(font.defaultPath, "the emoji font picker passes no start path by design (api.ts pickEmojiFont)").toBeUndefined();
  // The re-point picker targets library.db and starts at the current Library;
  // a folder picker is never used for re-pointing (O-08).
  expect(repoint).toMatchObject({ directory: false, multiple: false, defaultPath: "C:\\Library" });
  expect(repoint.filters).toEqual([{ name: "Stickerpack Library (library.db)", extensions: ["db"] }]);
  expect(create).toMatchObject({ directory: true, multiple: false });
  expect(create.defaultPath, "Create fresh Library's folder picker passes no start path by design (settings.tsx createFresh calls pickFolder() bare)").toBeUndefined();
});

e2e("[O-09] a clipboard that refuses the copy turns the copy button red, says so, and resets", async (e) => {
  const pm = new Pm(e);
  await e.openPack("Cats");
  const tile = (await pm.run((b) => b.stickerIds(b.packs[0].id), null))[0];
  await pm.tile(tile).click();
  await pm.settle(250);
  // The OS refusing the clipboard, stubbed where the app meets the platform.
  await e.page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")), readText: () => Promise.reject(new Error("denied")) },
    });
  });
  const copy = pm.page.locator('.pm-panel button[aria-label="Copy the Emoji String to the clipboard"]');
  await copy.click();
  await pm.settle(300);
  expect((await copy.getAttribute("class")) ?? "", "the danger tone paints the failure").toContain("tone-danger");
  expect(await e.page.locator('.pm-panel [role="status"]').innerText()).toBe("Copy failed");
  expect(await pm.title(copy)).toBe("Copy failed");
  // The flash restores to the plain button, as the success path does.
  await e.page.waitForFunction(() => {
    const b = document.querySelector('.pm-panel button[aria-label="Copy the Emoji String to the clipboard"]');
    return b !== null && !b.className.includes("tone-danger");
  }, undefined, { timeout: 5000 });
  expect(await pm.title(copy)).toBe("Copy to clipboard");

  // The Upload list's row copy buttons run through the same component; one row proves the wiring.
  await pm.openUploadList();
  const rowCopy = pm.page.locator(".ul-list > li").first().locator(".ul-copy-cell button");
  await rowCopy.click();
  await pm.settle(300);
  expect((await rowCopy.getAttribute("class")) ?? "").toContain("tone-danger");
});

e2e("[O-10] the Upload list's drag-out: below the threshold nothing starts, past it the sticker's id is dragged (and the thumbnail's)", async (e) => {
  const pm = new Pm(e);
  await e.openPack("Cats");
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run(async (b) => b.addThumbnail(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  const prev = pm.page.locator(".ul-list > li").first().locator(".ul-prev");
  const p = (await prev.boundingBox())!;
  const m = e.page.mouse;
  await m.move(p.x + p.width / 2, p.y + p.height / 2);
  await m.down();
  await m.move(p.x + p.width / 2 + 2, p.y + p.height / 2 + 1, { steps: 2 }); // below the 4px threshold
  await pm.settle(200);
  expect(await e.backend((b) => b.drags.length), "a 2px move does not start the OS drag").toBe(0);
  await m.move(p.x + p.width / 2 + 14, p.y + p.height / 2 + 2, { steps: 4 });
  await pm.settle(300);
  await m.up();
  await pm.settle(300);
  expect(await e.backend((b) => b.drags)).toEqual([{ kind: "sticker", id: ids[0] }]);

  // The thumbnail's row drags the thumbnail (the pack id, not a sticker's).
  const thumbPrev = pm.page.locator(".ul-list > li").last().locator(".ul-prev");
  const t = (await thumbPrev.boundingBox())!;
  await m.move(t.x + t.width / 2, t.y + t.height / 2);
  await m.down();
  await m.move(t.x + t.width / 2 + 10, t.y + t.height / 2 + 1, { steps: 4 });
  await pm.settle(300);
  await m.up();
  await pm.settle(200);
  expect(await e.backend((b) => b.drags)).toEqual([
    { kind: "sticker", id: ids[0] },
    { kind: "thumbnail", id: (await e.backend((b) => b.packs[0].id)) },
  ]);
});

e2e("[O-11] \"Open in explorer\" reveals exactly the row's own file, and the thumbnail's its own; a Missing row cannot", async (e) => {
  const pm = new Pm(e);
  await e.openPack("Cats");
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[1]); // #2 goes Missing
  await pm.run(async (b) => b.addThumbnail(b.packs[0].id), null);
  await pm.refreshButton.click();
  await pm.settle(400);
  await pm.openUploadList();
  const rows = await pm.uploadRows();
  expect(rows[1].openDisabled).toBe(true);
  const revealCalls = () => e.backend((b) => b.calls.filter((c: any) => c.cmd === "reveal_sticker" || c.cmd === "reveal_thumbnail").map((c: any) => ({ cmd: c.cmd, id: c.info.stickerId ?? c.info.packId })));
  for (const i of [0, 2]) {
    await pm.page.locator(".ul-list > li").nth(i).locator(".ul-open").click();
    await pm.settle(300);
  }
  // The thumbnail's own Open in explorer (the last row) reveals the thumbnail.
  await pm.page.locator(".ul-list > li").last().locator(".ul-open").click();
  await pm.settle(300);
  expect(await revealCalls()).toEqual([
    { cmd: "reveal_sticker", id: ids[0] },
    { cmd: "reveal_sticker", id: ids[2] },
    { cmd: "reveal_thumbnail", id: await e.backend((b) => b.packs[0].id) },
  ]);
});

e2e("[O-12] a refused custom font keeps the style that is live, and a font over the engine's cap is refused naming the limit", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  const flat = (t: string) => t.replace(/\s+/g, " ").trim();
  // Custom goes live first (ST-02 covers the picker itself).
  await pm.run(async (b) => b.addFontFile("C:\\fixtures\\emoji.ttf"), null);
  await e.answerDialog("C:\\fixtures\\emoji.ttf");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(600);
  expect(await pm.emojiSelect.inputValue()).toBe("custom");

  // A bad re-pick (a .txt): the previous style keeps rendering, nothing sticks.
  await e.answerDialog("C:\\fixtures\\notes.txt");
  await pm.page.locator('.card button:has-text("Choose another file…")').click();
  await pm.settle(600);
  expect(await pm.cardMessages("Emoji font")).toEqual(["not a .ttf, .otf or .woff2 font file: C:\\fixtures\\notes.txt"]);
  expect(await pm.emojiSelect.inputValue(), "a bad pick keeps the previous style").toBe("custom");
  expect(flat(await pm.emojiUsing()), "the remembered file is untouched").toBe("Using: C:\\fixtures\\emoji.ttf");
  expect(await pm.page.evaluate(() => (window as any).__e2e.backend.emojiStyle)).toBe("custom");

  // A font over the engine's 128 MiB cap: the message names the limit before
  // the engine's opaque refusal (commands.rs CUSTOM_EMOJI_FONT_MAX_BYTES).
  await pm.run(async (b) => {
    await b.addFontFile("C:\\fixtures\\huge.ttf");
    b.setFileSize("C:\\fixtures\\huge.ttf", 129 * 1024 * 1024);
  }, null);
  await e.answerDialog("C:\\fixtures\\huge.ttf");
  await pm.page.locator('.card button:has-text("Choose another file…")').click();
  await pm.settle(700);
  const [message] = await pm.cardMessages("Emoji font");
  expect(message).toBe(
    "font file C:\\fixtures\\huge.ttf is 129 MB; the app's embedded web engine (WebView2) refuses web fonts over 128 MB, " +
      "so this one cannot be loaded — pick a smaller font file",
  );
  expect(await pm.emojiSelect.inputValue(), "an over-cap pick keeps the previous style too").toBe("custom");
});

e2e("[O-12] a stored custom font the engine refuses at app start falls back to Android, saying so in Settings", async (e) => {
  const pm = new Pm(e);
  // Boot is where the fallback lives (main.ts applyEmojiStyle, never throwing):
  // stage the CONFIG the way a crashed pick or a swapped file leaves it — the
  // style is custom and the file's bytes are garbage, so the web engine's
  // FontFace rejects them — then boot the app by creating the first-run
  // Library, which lands in the shell through the same boot() as app start.
  await e.page.goto(`${BASE_URL}?library=unconfigured`);
  await e.page.waitForSelector(".first-run");
  await e.backend((b) => {
    b.writeJunk("C:\\fixtures\\broken.ttf", 40); // raw garbage bytes: FontFace refuses them
    b.emojiStyle = "custom";
    b.customEmojiFontPath = "C:\\fixtures\\broken.ttf";
  });
  await e.answerDialog("E:\\Packs\\Font Library");
  await e.page.locator('.first-run button:has-text("Choose folder…")').click();
  await e.page.locator('.first-run button:has-text("Create Library")').click();
  await e.page.waitForSelector(ACTIVE_TAB);
  await e.tab("Settings");
  // The problem line the owner reads, with the engine's own words for the file.
  const [problem] = await pm.cardMessages("Emoji font");
  expect(problem).toContain("The custom emoji font could not be loaded; showing Android emoji instead.");
  expect(problem).toContain("broken.ttf looks like a font, but the app's embedded web engine refused to load it.");
  // The choice stays Custom (the preference is what the config holds), while
  // the emoji draw with the ANDROID stack — the fallback the acceptance asks
  // for, applied at start, with no restart.
  expect(await pm.emojiSelect.inputValue()).toBe("custom");
  const stack = await e.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-emoji"));
  expect(stack, "Android emoji render (the bundled Noto stack)").toContain('"SPM Noto Color Emoji"');
  expect(stack, "the refused custom face is not in the stack").not.toContain("SPM Custom Emoji");
});

e2e("[O-13] Light and Dark hand the window its theme; Follow system hands it back (the recorded set_theme calls)", async (e) => {
  const pm = new Pm(e);
  const themes = () => e.backend((b) => b.calls.filter((c: any) => c.cmd === "plugin:window|set_theme").map((c: any) => c.info.value));
  await pm.showSettings();
  await pm.settle(300);
  const before = await themes();
  await pm.themeSelect.selectOption("dark");
  await pm.settle(300);
  await pm.themeSelect.selectOption("light");
  await pm.settle(300);
  await pm.themeSelect.selectOption("system");
  await pm.settle(300);
  const after = await themes();
  expect(after.slice(before.length)).toEqual(["dark", "light", null]);
});

e2e("[O-17] the page's color-scheme follows the app's theme, so native highlights never fight it", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  const scheme = () => e.page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  await pm.themeSelect.selectOption("dark");
  await pm.settle(300);
  expect(await scheme()).toBe("dark");
  await pm.themeSelect.selectOption("light");
  await pm.settle(300);
  expect(await scheme()).toBe("light");
  await pm.themeSelect.selectOption("system");
  await pm.settle(300);
  await e.page.emulateMedia({ colorScheme: "dark" });
  await pm.settle(300);
  expect(await scheme(), "Follow system tracks the OS").toBe("dark");
});

/** Re-point at the prepared second Library (its own rows, ids included). */
async function repointToSecond(e: import("./harness/editor").Ed): Promise<void> {
  await e.answerDialog("D:\\Restored2\\library.db");
  await e.tab("Settings");
  await e.page.locator('button:has-text("Re-point to another Library…")').click();
  await e.settle(800);
}

e2e("[O-06] re-pointing at another Library with COLLIDING sticker ids: the links report the sticker gone and the off-screen Edit session is refused, instead of landing on the other Library's", async (e) => {
  // Save a sticker, so a note link exists for id 104 in the old Library's "Cats".
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  // A second Library whose "Cats" reuses every id the first one used —
  // sticker 104 there is a DIFFERENT sticker (commands.rs set_library_path
  // loads the new database's rows; the app's generation bookkeeping decides).
  // The pack id is its own, never one of its sticker ids.
  await e.backend(async (b) => {
    await b.prepareOtherLibrary("D:\\Restored2", 100, "Cats", "cats", [101, 102, 103, 104]);
  });
  await repointToSecond(e);
  // The session stayed open off screen (the re-point ran from Settings); its
  // note's link must not select the new Library's sticker 104.
  await e.tab("Editor");
  const link = e.page.locator("p.editor-message button.editor-link");
  expect(await link.count()).toBe(1);
  await link.click();
  // The click's round trip (a Pack Manager lookup that finds the id gone and
  // hands the reason back to the Editor) can outlast any fixed settle under a
  // full-suite load, so the end state is waited for, not slept past.
  await e.page.waitForFunction(
    () => ((document.querySelector("p.editor-message") as HTMLElement | null)?.innerText ?? "").includes("no longer exists"),
    undefined,
    { timeout: 10_000 },
  );
  expect(await e.activeTab()).toBe("Editor");
  expect(await e.say()).toBe("Sticker #4 of “Cats” no longer exists (it was saved into the Library used before).");
  // The same off-screen session is refused AT ONCE on its return (CHECKLIST
  // O-06): the Emoji box disabled, Replace refused, each with its reason.
  await e.layerTab("Emoji");
  const box = e.page.locator("textarea.editor-emoji-input");
  expect(await box.isDisabled(), "the Emoji box is disabled at once").toBe(true);
  expect(await e.title(box)).toBe("Emoji String — This sticker belongs to the Library used before, so its Emoji String cannot be edited.");
  await e.openSave();
  expect(await e.saveDialog.locator("input[name=save-target][value=replace]").isDisabled()).toBe(true);
  expect(await e.saveDialog.locator(".message").innerText()).toBe(
    "Sticker #4 of “Cats” belongs to the Library used before, so it cannot be replaced. Save it as a new sticker instead.",
  );
  await e.saveDialog.locator("button:has-text('Cancel')").first().click();
  await e.settle(300);
  // The Pack Manager now serves the NEW Library: its four stickers — the
  // id-104 tile there is the OTHER library's own row (the DOM the owner sees,
  // never a value read back from the fake).
  await e.tab("Pack Manager");
  await e.page.waitForSelector(".pm-list");
  await e.settle(300);
  const pm = new Pm(e);
  await pm.openByRowClick("Cats");
  const tiles = await pm.tiles();
  expect(tiles.map((t) => t.id)).toEqual([101, 102, 103, 104]);
  expect(tiles.map((t) => t.position)).toEqual(["1", "2", "3", "4"]);
});

e2e("[O-15] the UI wiring of the Library rules: Replace… fills a Missing slot through the real button, keeping position, emoji and its own file name", async (e) => {
  // The Rust rules are covered by their own tests (packs.rs, stickers.rs,
  // desync.rs); this is the UI half the audit wanted: the pack view's
  // Replace… drives the real command through the real dialog.
  const pm = new Pm(e);
  await e.openPack("Cats");
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.run((b, arg: { id: number; emoji: string }) => b.setEmoji(arg.id, arg.emoji), { id: ids[1], emoji: "🎈🎈🎈" });
  // The slot's own file name, the way the owner reads it in the detail panel
  // (the "File" row's value). The name survives the file going Missing (it is
  // the Library row's own name), so it is read from the Missing tile — never
  // a pin on the core's padding — and the same row after the Replace says
  // "the slot kept its own name" without it. pm.meta() returns the dt/dd
  // pairs flat: key, then value.
  await pm.run((b, id: number) => b.dropStickerFile(id), ids[1]); // #2 goes Missing
  await pm.refreshButton.click();
  await e.page.waitForFunction((id) => document.querySelector(`.pm-tile[data-id="${id}"]`)?.classList.contains("missing") === true, ids[1]);
  // The slot the way the owner sees it: Missing art, dashed boundary.
  expect(await pm.tile(ids[1]).evaluate((n) => n.classList.contains("missing"))).toBe(true);
  // The position the Replace must keep, read before it happens.
  const posBefore = (await pm.tiles()).find((t) => t.id === ids[1])?.position;
  expect(posBefore, "the slot sits at #2 before the Replace").toBe("2");
  const metaValue = (rows: string[], key: string) => rows[rows.indexOf(key) + 1];
  await pm.tile(ids[1]).click();
  await pm.settle(250);
  const nameBefore = metaValue(await pm.meta(), "File");
  expect(nameBefore, "the detail panel names the slot's file").toMatch(/\.(png|webp)$/);
  // Replace… through the real picker: a valid 512×512 file. The tile is
  // already selected (this selection is the panel's fresh mount, after the
  // Refresh reloaded the view).
  await e.answerDialog(["C:\\fixtures\\square.png"]);
  await pm.panelButton("Replace…").click();
  // The outcome's end state, waited for (a round trip under suite load can
  // outlast any fixed settle): the notice says it.
  await e.page.waitForFunction(
    () => ((document.querySelector(".pm-banner-info .pm-banner-body") as HTMLElement | null)?.innerText ?? "").includes("replaced"),
  );
  expect(await pm.notice()).toBe("Sticker #2 replaced.");
  expect(await pm.tile(ids[1]).evaluate((n) => n.classList.contains("missing"))).toBe(false);
  expect(await pm.stickerCount()).toBe("3 stickers");
  // Position kept: the replaced sticker still sits at #2 of the three tiles.
  const tilesAfter = await pm.tiles();
  expect(tilesAfter.map((t) => t.position)).toEqual(["1", "2", "3"]);
  expect(tilesAfter.find((t) => t.id === ids[1])?.position, "Replace keeps the slot's position").toBe("2");
  await pm.tile(ids[1]).click();
  await pm.settle(250);
  expect(await pm.emojiBox.inputValue()).toBe("🎈🎈🎈");
  // The name the owner sees is unchanged — the slot kept its own file (the
  // replacement lands under the slot's numbered name, whatever the core pads
  // it to; the fake's padding is not this test's to pin).
  expect(metaValue(await pm.meta(), "File"), "the slot kept its own file name").toBe(nameBefore);
  // And the file under that name is the picked replacement's real bytes, not
  // just non-empty (the fake's fixture is the source of that size).
  const replacementBytes = await pm.run((b) => b.files.get("C:\\fixtures\\square.png").bytes.length, null);
  const onDisk = await pm.run((b, id: number) => {
    const s = b.stickers.find((q: any) => q.id === id);
    return b.files.get(b.stickerPath(s)).bytes.length;
  }, ids[1]);
  expect(onDisk, "the file on disk is the replacement's").toBe(replacementBytes);
});

e2e("[O-05] the save wiring: the file on disk decodes to the saved format and size, and the note's KB matches it", async (e) => {
  await e.openImage(FIX.square);
  await e.openSave();
  await e.pickPack("Cats");
  await e.pressSave();
  const note = await e.note();
  const saved = await e.page.evaluate(async () => {
    const b = (window as any).__e2e.backend;
    const s = b.stickers.at(-1);
    const f = b.files.get(b.stickerPath(s));
    const bmp = await createImageBitmap(new Blob([f.bytes]));
    return { name: s.fileName, bytes: f.bytes.length, w: bmp.width, h: bmp.height };
  });
  // The note the owner reads names the file that landed on disk, and the
  // numbered name agrees with the position the note itself gives it — the
  // core's digit padding is the core's, never this test's to pin.
  const named = /Saved as (\d+)\.(png|webp), sticker #(\d+) of “Cats” \(/.exec(note);
  expect(named, "the note names the saved file and its position").not.toBeNull();
  expect(saved.name, "the file on disk is the one the note names").toBe(`${named![1]}.${named![2]}`);
  expect(Number(named![1]), "the numbered file name matches the position the note names").toBe(Number(named![3]));
  // The written file is a real decodable PNG of the sticker canvas (the Rust
  // encoder's own tests cover the bytes; this is the webview's half).
  expect([saved.w, saved.h]).toEqual([512, 512]);
  // The note's size is the file's real size (formatBytes: KB of 1024).
  const kb = (saved.bytes / 1024).toFixed(1);
  expect(note).toContain(`(${kb} KB)`);
});
