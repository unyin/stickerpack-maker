// CHECKLIST "Settings" (ST-01..ST-11), against the fake Library and the fake
// Rust config. Every test name starts with its id (tests/e2e/CHECKLIST.md).
// SPEC §2 (Settings, the emoji font), §3 (Library) and the Rust commands'
// contracts (src-tauri/src/commands.rs) are the reference; the fake mirrors the
// commands' wording, so the messages asserted here are the core's.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { Pm } from "./harness/pack-manager";

/** Inner text with its line breaks flattened (the "Using:" row puts its <code> on a line of its own). */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The `--font-emoji` stack the app draws emoji with (src/emoji-style.ts sets it on <html>). */
const emojiStack = (pm: Pm) =>
  pm.page.evaluate(() => document.documentElement.style.getPropertyValue("--font-emoji").trim());

e2e("[ST-01] Appearance: Light and Dark flip the theme and the choice survives a reload; Follow system tracks the OS", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  // The default is Follow system (no override stored), and the app resolves it live.
  expect(await pm.themeSelect.inputValue()).toBe("system");
  expect(await pm.theme()).toBe("light");

  await pm.themeSelect.selectOption("dark");
  await pm.settle(150);
  expect(await pm.theme()).toBe("dark");
  await pm.themeSelect.selectOption("light");
  await pm.settle(150);
  expect(await pm.theme()).toBe("light");

  // A reload is a real app start: the preference is stored outside the fake's Library.
  // Dark, not Light: the OS here is light, so a lost override would reload as light.
  await pm.themeSelect.selectOption("dark");
  await pm.settle(150);
  await pm.reload();
  await pm.showSettings();
  expect(await pm.theme()).toBe("dark");
  expect(await pm.themeSelect.inputValue()).toBe("dark");

  // Back to Follow system: the stored override is gone and the OS setting decides again.
  await pm.themeSelect.selectOption("system");
  await pm.settle(200);
  expect(await pm.page.evaluate(() => localStorage.getItem("stickerpack.theme"))).toBe(null);
  await pm.page.emulateMedia({ colorScheme: "dark" });
  await pm.settle(250);
  expect(await pm.theme()).toBe("dark");
  await pm.page.emulateMedia({ colorScheme: "light" });
  await pm.settle(250);
  expect(await pm.theme()).toBe("light");
});

e2e("[ST-02] Emoji font: all four styles change the drawing stack, and Custom asks for a file and names it", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  expect(await pm.emojiSelect.inputValue()).toBe("android");
  expect(await emojiStack(pm)).toContain("SPM Noto Color Emoji");
  expect(await pm.emojiUsing()).toBe("");

  // Twemoji: the bundled second face.
  await pm.emojiSelect.selectOption("twemoji");
  await pm.settle(300);
  expect(await pm.emojiSelect.inputValue()).toBe("twemoji");
  expect(await emojiStack(pm)).toContain("SPM Twemoji");
  expect(await pm.page.evaluate(() => (window as any).__e2e.backend.emojiStyle)).toBe("twemoji");

  // Windows: the system face, no bundled head in the stack.
  await pm.emojiSelect.selectOption("windows");
  await pm.settle(300);
  expect(await pm.emojiSelect.inputValue()).toBe("windows");
  expect(await emojiStack(pm)).not.toContain("SPM ");
  expect(await emojiStack(pm)).toContain("Segoe UI Emoji");

  // Custom: the file dialog is the mocked picker; the chosen file is read and named.
  // The file must exist on the fake disk, as Rust reads it from there.
  await pm.run((b) => b.addFontFile("C:\\fixtures\\emoji.ttf"), null);
  await e.answerDialog("C:\\fixtures\\emoji.ttf");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(600);
  expect(await pm.emojiSelect.inputValue()).toBe("custom");
  expect(flat(await pm.emojiUsing())).toBe("Using: C:\\fixtures\\emoji.ttf");
  expect(await emojiStack(pm)).toContain("SPM Custom Emoji");
  expect(await pm.page.locator('.card button:has-text("Choose another file…")').isVisible()).toBe(true);
  expect(await pm.cardMessages("Emoji font")).toEqual([]);
  expect(await pm.page.evaluate(() => (window as any).__e2e.backend.customEmojiFontPath)).toBe("C:\\fixtures\\emoji.ttf");

  // Switching away and back reuses the remembered file: no picker, no message.
  await pm.emojiSelect.selectOption("android");
  await pm.settle(250);
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(500);
  expect(await pm.emojiSelect.inputValue()).toBe("custom");
  expect(flat(await pm.emojiUsing())).toBe("Using: C:\\fixtures\\emoji.ttf");
  expect(await pm.cardMessages("Emoji font")).toEqual([]);
});

e2e("[ST-03] Emoji font: a wrong suffix and a file the web engine refuses are both refused, with the reason shown", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  // The picker's filter is only a hint; the core's suffix rule is the real bound.
  await e.answerDialog("C:\\fixtures\\notes.txt");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(500);
  expect(await pm.cardMessages("Emoji font")).toEqual(["not a .ttf, .otf or .woff2 font file: C:\\fixtures\\notes.txt"]);
  // Nothing stuck: the select is back on the style that is really rendering.
  expect(await pm.emojiSelect.inputValue()).toBe("android");
  expect(await emojiStack(pm)).toContain("SPM Noto Color Emoji");
  expect((await pm.calls()).includes("set_emoji_style")).toBe(false);

  // A file with the right suffix but no font inside: the engine refuses it, and the
  // message says so plainly instead of quoting the engine's opaque error.
  await pm.run((b) => b.writeJunk("C:\\fixtures\\broken.ttf", 40), null);
  await e.answerDialog("C:\\fixtures\\broken.ttf");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(700);
  // The engine's own raw refusal of the same 40 zero bytes, asked of this browser directly.
  const engineError = await brokenFontError(pm);
  // Exact text: file NAME first (no directory), no second sentence, the engine's raw error in brackets.
  expect(await pm.cardMessages("Emoji font")).toEqual([
    `broken.ttf looks like a font, but the app's embedded web engine refused to load it. (${engineError})`,
  ]);
  // The earlier style keeps rendering.
  expect(await pm.emojiSelect.inputValue()).toBe("android");
  expect(await emojiStack(pm)).toContain("SPM Noto Color Emoji");
  expect(await emojiStack(pm)).not.toContain("SPM Custom Emoji");
  expect((await pm.calls()).includes("set_emoji_style")).toBe(false);
});

async function brokenFontError(pm: Pm): Promise<string> {
  const message = await pm.page.evaluate(async () => {
    try {
      await new FontFace("SPM probe", new Uint8Array(40)).load();
      return "loaded";
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  });
  expect(message).not.toBe("loaded");
  return message;
}

e2e("[ST-04b] a re-point the app cannot save reports the config error and keeps the old Library", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  const before = await pm.libraryPath();
  await pm.run((b) => {
    b.addLibraryDir("D:\\Restored");
    b.configWriteFailure = "Access is denied. (os error 5)";
  }, null);
  await e.answerDialog("D:\\Restored\\library.db");
  await pm.page.getByRole("button", { name: "Re-point to another Library…" }).click();
  await pm.page.getByText(/^cannot write config /).waitFor({ timeout: 5000 });
  expect(await pm.cardMessage("Library path")).toBe(
    "cannot write config C:\\Users\\owner\\AppData\\Roaming\\com.stickerpackmaker.desktop\\config.json: Access is denied. (os error 5)",
  );
  expect(await pm.libraryPath()).toBe(before);
  expect(await pm.run((b) => b.libraryPath, null)).toBe(before);
});

e2e("[ST-04] Library path: re-pointing at a picked library.db switches the Library and lands back on Settings", async (e) => {
  const pm = new Pm(e);
  const before = await pm.run((b) => b.libraryPath, null);
  await pm.run((b) => b.addLibraryDir("D:\\Restored"), null);
  await pm.showSettings();
  expect(await pm.libraryPath()).toBe(before);
  expect(await pm.libraryStatus()).toBe("Status: Ready");

  await e.answerDialog("D:\\Restored\\library.db");
  await pm.page.locator('.card button:has-text("Re-point to another Library…")').click();
  await pm.settle(900);
  // The app re-boots on Settings, so the new path shows at once.
  expect(await e.activeTab()).toBe("Settings");
  expect(await pm.libraryPath()).toBe("D:\\Restored");
  expect(await pm.libraryStatus()).toBe("Status: Ready");
  expect(await pm.cardMessage("Library path")).toBe("");
  // Re-pointing passes the picked file's folder, never the file.
  const args = await pm.page.evaluate(
    () => (window as any).__e2e.backend.calls.filter((c: any) => c.cmd === "repoint_library").map((c: any) => c.info.path),
  );
  expect(args).toEqual(["D:\\Restored"]);
});

e2e("[ST-05] Library path: a file that is not library.db is refused with Settings' own wording, and Cancel keeps the Library", async (e) => {
  const pm = new Pm(e);
  const before = await pm.run((b) => b.libraryPath, null);
  await pm.showSettings();

  await e.answerDialog("D:\\Restored\\notes.txt");
  await pm.page.locator('.card button:has-text("Re-point to another Library…")').click();
  await pm.settle(600);
  expect(await pm.cardMessage("Library path")).toBe("Please select the library.db file inside your Library folder.");
  expect(await pm.libraryPath()).toBe(before);
  expect((await pm.calls()).includes("repoint_library")).toBe(false);

  // Cancel (the picker answers nothing): no message, no command, same Library.
  await pm.page.locator('.card button:has-text("Re-point to another Library…")').click();
  await pm.settle(600);
  expect(await pm.cardMessage("Library path")).toBe("");
  expect(await pm.libraryPath()).toBe(before);
  expect((await pm.calls()).includes("repoint_library")).toBe(false);
});

e2e("[ST-06] Library path: a folder without an intact Library is refused with the core's message and the old path stays", async (e) => {
  const pm = new Pm(e);
  const before = await pm.run((b) => b.libraryPath, null);
  // The fake runs the core's validate_intact: a folder of loose files, a foreign database, no folder at all.
  await pm.run((b) => {
    b.addLibraryDir("D:\\Broken", ["01.png", "02.png"]);
    b.addLibraryDir("D:\\Foreign", ["library.db"], false);
  }, null);
  await pm.showSettings();
  const refusals: [string, string][] = [
    [
      "D:\\Broken",
      "D:\\Broken does not contain library.db. Re-pointing expects an intact Library (database included); reconstructing a Library from orphaned files is not supported.",
    ],
    [
      "D:\\Foreign",
      "D:\\Foreign\\library.db contains a database, but it is not a Stickerpack Maker Library (missing or unrecognized bootstrap schema)",
    ],
    ["D:\\Nowhere", "D:\\Nowhere is not an existing folder"],
  ];
  for (const [folder, refusal] of refusals) {
    await e.answerDialog(`${folder}\\library.db`);
    await pm.page.locator('.card button:has-text("Re-point to another Library…")').click();
    await pm.settle(700);
    expect(await pm.cardMessage("Library path")).toBe(refusal);
    expect(await pm.libraryPath()).toBe(before);
    expect(await pm.libraryStatus()).toBe("Status: Ready");
  }
});

e2e("[ST-07] Library path: Create fresh Library… confirms the folder first and only then creates the Library", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  await e.answerDialog("E:\\Packs\\New Library");
  await pm.page.locator('.card button:has-text("Create fresh Library…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  expect(await pm.dialogTitle()).toBe("Create fresh Library");
  expect(await pm.dialogBody()).toContain("Create a fresh Library in:");
  expect(await pm.dialogBody()).toContain("E:\\Packs\\New Library");
  expect(await pm.dialogBody()).toContain("The folder must be empty.");
  expect(await pm.dialogButtons()).toEqual(["Create Library", "Cancel"]);
  // Cancel is the safe default: it holds the focus, so Enter would not create anything.
  expect(await pm.focusedLabel()).toBe("Cancel");
  const before = await pm.libraryPath();
  // Esc is the safe choice: nothing is created and the Library stays.
  await pm.esc();
  expect(await pm.page.locator("[data-slot=dialog-content]").count()).toBe(0);
  expect((await pm.calls()).includes("create_library")).toBe(false);
  expect(await pm.libraryPath()).toBe(before);

  await e.answerDialog("E:\\Packs\\New Library");
  await pm.page.locator('.card button:has-text("Create fresh Library…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Create Library");
  await pm.settle(900);
  // The app re-boots on the new Library and lands back on Settings.
  expect(await e.activeTab()).toBe("Settings");
  expect(await pm.libraryPath()).toBe("E:\\Packs\\New Library");
  expect(await pm.libraryStatus()).toBe("Status: Ready");
  expect((await pm.calls()).filter((c) => c === "create_library")).toHaveLength(1);
});

e2e("[ST-07b] creating a fresh Library when config cannot be saved reports the error and keeps the old Library", async (e) => {
  const pm = new Pm(e);
  const folder = "E:\\Packs\\New Library";
  await pm.showSettings();
  const before = await pm.libraryPath();
  await pm.run((b) => void (b.configWriteFailure = "Access is denied. (os error 5)"), null);

  await e.answerDialog(folder);
  await pm.card("Library path").getByRole("button", { name: "Create fresh Library…" }).click();
  await pm.clickDialog("Create Library");
  await pm.page.getByText(/^cannot write config /).waitFor({ timeout: 5000 });
  expect(await pm.cardMessage("Library path")).toBe(
    "cannot write config C:\\Users\\owner\\AppData\\Roaming\\com.stickerpackmaker.desktop\\config.json: Access is denied. (os error 5)",
  );
  expect(await pm.libraryPath()).toBe(before);
  expect(await pm.libraryStatus()).toBe("Status: Ready");
  expect(await pm.run((b) => b.libraryPath, null)).toBe(before);
  // commands.rs creates the database before it tries to persist the selection.
  expect(await pm.run((b, path) => b.libraryDirs.get(path)?.entries, folder)).toEqual(["library.db"]);
});

e2e("[ST-11] Library path: Create fresh Library… on a folder that already holds files is refused with the core's message", async (e) => {
  const pm = new Pm(e);
  const before = await pm.run((b) => b.libraryPath, null);
  await pm.run((b) => b.addLibraryDir("E:\\Occupied", ["notes.txt"]), null);
  await pm.showSettings();
  await e.answerDialog("E:\\Occupied");
  await pm.page.locator('.card button:has-text("Create fresh Library…")').click();
  await pm.page.waitForSelector("[data-slot=dialog-content]");
  await pm.settle(250);
  await pm.clickDialog("Create Library");
  await pm.settle(600);
  expect(await pm.cardMessage("Library path")).toBe(
    "E:\\Occupied is not empty. A fresh Library requires an empty folder; moving or reconstructing an existing Library is not supported in v1.",
  );
  expect(await pm.libraryPath()).toBe(before);
});

e2e("[ST-08] Credits: Open licence texts reports the core's failure in the card's message line", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  // The success path asks the core to open the texts (in the system's text app) and says nothing.
  await pm.page.locator('.card button:has-text("Open licence texts")').click();
  await pm.settle(400);
  expect((await pm.calls()).filter((c) => c === "open_licence_texts")).toHaveLength(1);
  expect(await pm.cardMessage("Credits")).toBe("");

  const failure = "cannot find the licence texts at C:\\Program Files\\Stickerpack Maker\\THIRD-PARTY-NOTICES.txt: reinstall the app";
  await pm.run((b, reason: string) => void (b.licenceFailure = reason), failure);
  await pm.page.locator('.card button:has-text("Open licence texts")').click();
  await pm.settle(400);
  expect(await pm.cardMessage("Credits")).toBe(failure);
});

e2e(
  "[ST-09] an unusable Library boots on Settings with the shell's banner and the card's status",
  async (e) => {
    const pm = new Pm(e);
    expect(await e.activeTab()).toBe("Settings");
    const banner = pm.page.locator(".banner[role=alert]");
    expect(await banner.innerText()).toBe(
      "Library problem. The database is missing. Open Settings to re-point at an intact Library or create a fresh one.",
    );
    expect(await pm.libraryStatus()).toBe("Status: Not usable: The database is missing");
    expect(await pm.libraryPath()).toBe("C:\\Library");
  },
  { query: "?library=invalid&error=The%20database%20is%20missing" },
);

e2e(
  "[ST-10] first run: the default Library path is suggested, another folder can be chosen, and creating it lands on the Editor",
  async (e) => {
    const pm = new Pm(e);
    const path = pm.page.locator(".first-run code.path");
    await pm.page.waitForSelector(".first-run");
    expect((await pm.page.locator(".first-run h1").innerText()).trim()).toBe("Welcome to Stickerpack Maker");
    expect(await path.innerText()).toBe("C:\\Users\\owner\\Documents\\Stickerpack Library");
    expect(await pm.page.locator('.first-run button:has-text("Create Library")').isEnabled()).toBe(true);

    // Choose another folder: the suggested path follows the picker's answer.
    await e.answerDialog("E:\\Packs\\Library");
    await pm.page.locator('.first-run button:has-text("Choose folder…")').click();
    await pm.settle(400);
    expect(await path.innerText()).toBe("E:\\Packs\\Library");

    // Create it: the Library exists and the app lands on the Editor.
    await pm.page.locator('.first-run button:has-text("Create Library")').click();
    await pm.page.waitForSelector("button.nav-btn[data-active][data-view=editor]");
    await pm.settle(400);
    expect(await pm.page.locator(".first-run").count()).toBe(0);
    expect(await e.activeTab()).toBe("Editor");
    expect(await pm.page.evaluate(() => (window as any).__e2e.backend.libraryPath)).toBe("E:\\Packs\\Library");
  },
  { query: "?library=unconfigured" },
);

e2e("[ST-02b] Emoji font: Choose another file… repicks the Custom font; a cancelled or refused repick keeps the current one", async (e) => {
  const pm = new Pm(e);
  await pm.run((b) => {
    b.addFontFile("C:\\fixtures\\emoji.ttf");
    b.addFontFile("D:\\Fonts\\other.ttf");
    b.writeJunk("C:\\fixtures\\broken.ttf", 40);
  }, null);
  await pm.showSettings();
  await e.answerDialog("C:\\fixtures\\emoji.ttf");
  await pm.emojiSelect.selectOption("custom");
  await pm.settle(600);
  expect(flat(await pm.emojiUsing())).toBe("Using: C:\\fixtures\\emoji.ttf");
  const repick = pm.page.locator('.card button:has-text("Choose another file…")');

  // A second file replaces the first: named, stored, drawn.
  await e.answerDialog("D:\\Fonts\\other.ttf");
  await repick.click();
  await pm.settle(600);
  expect(flat(await pm.emojiUsing())).toBe("Using: D:\\Fonts\\other.ttf");
  expect(await pm.run((b) => b.customEmojiFontPath, null)).toBe("D:\\Fonts\\other.ttf");
  expect(await emojiStack(pm)).toContain("SPM Custom Emoji");
  expect(await pm.cardMessages("Emoji font")).toEqual([]);

  // A cancelled picker keeps it and says nothing.
  await repick.click();
  await pm.settle(400);
  expect(flat(await pm.emojiUsing())).toBe("Using: D:\\Fonts\\other.ttf");
  expect(await pm.cardMessages("Emoji font")).toEqual([]);

  // A file the engine refuses: the reason shows, and the current font stays stored and drawn.
  await e.answerDialog("C:\\fixtures\\broken.ttf");
  await repick.click();
  await pm.settle(700);
  expect(await pm.cardMessages("Emoji font")).toEqual([
    `broken.ttf looks like a font, but the app's embedded web engine refused to load it. (${await brokenFontError(pm)})`,
  ]);
  expect(flat(await pm.emojiUsing())).toBe("Using: D:\\Fonts\\other.ttf");
  expect(await pm.run((b) => b.customEmojiFontPath, null)).toBe("D:\\Fonts\\other.ttf");
  expect(await pm.emojiSelect.inputValue()).toBe("custom");
  expect(await emojiStack(pm)).toContain("SPM Custom Emoji");
});

e2e("[ST-02c] Emoji font: a choice the app cannot save is reported in the core's words and does not render", async (e) => {
  const pm = new Pm(e);
  await pm.showSettings();
  await pm.run((b) => void (b.configWriteFailure = "Access is denied. (os error 5)"), null);
  await pm.emojiSelect.selectOption("twemoji");
  await pm.settle(400);
  expect(await pm.cardMessages("Emoji font")).toEqual([
    "cannot write config C:\\Users\\owner\\AppData\\Roaming\\com.stickerpackmaker.desktop\\config.json: Access is denied. (os error 5)",
  ]);
  // Nothing stuck: the select, the drawing stack and the stored style are all still Android.
  expect(await pm.emojiSelect.inputValue()).toBe("android");
  expect(await emojiStack(pm)).toContain("SPM Noto Color Emoji");
  expect(await emojiStack(pm)).not.toContain("SPM Twemoji");
  expect(await pm.run((b) => b.emojiStyle, null)).toBe("android");

  // Once the config can be written again, the same choice goes through.
  await pm.run((b) => void (b.configWriteFailure = null), null);
  await pm.emojiSelect.selectOption("twemoji");
  await pm.settle(400);
  expect(await pm.cardMessages("Emoji font")).toEqual([]);
  expect(await emojiStack(pm)).toContain("SPM Twemoji");
});

e2e(
  "[ST-10b] first run: no default path, a cancelled pick, and a folder the core refuses all keep the screen; another folder then works",
  async (e) => {
    const pm = new Pm(e);
    await pm.run((b) => b.addLibraryDir("E:\\Occupied", ["notes.txt"]), null);
    const path = pm.page.locator(".first-run code.path");
    const create = pm.page.locator('.first-run button:has-text("Create Library")');
    const message = pm.page.locator(".first-run .message");
    await pm.page.waitForSelector(".first-run");
    await pm.settle(300);
    expect(await path.innerText()).toBe("No default available — choose a folder.");
    expect(await message.innerText()).toBe("cannot resolve Documents folder: unknown path");
    expect(await create.isDisabled()).toBe(true);

    // A cancelled picker changes nothing.
    await pm.page.locator('.first-run button:has-text("Choose folder…")').click();
    await pm.settle(400);
    expect(await path.innerText()).toBe("No default available — choose a folder.");
    expect(await create.isDisabled()).toBe(true);

    // A folder that is not empty: the core's refusal, the screen stays, Create can be pressed again.
    await e.answerDialog("E:\\Occupied");
    await pm.page.locator('.first-run button:has-text("Choose folder…")').click();
    await pm.settle(400);
    expect(await message.innerText()).toBe("");
    await create.click();
    await pm.settle(500);
    expect(await message.innerText()).toBe(
      "E:\\Occupied is not empty. A fresh Library requires an empty folder; moving or reconstructing an existing Library is not supported in v1.",
    );
    expect(await pm.page.locator(".first-run").count()).toBe(1);
    expect(await create.isEnabled()).toBe(true);
    expect(await pm.run((b) => b.libraryPath, null)).toBe(null);

    await e.answerDialog("E:\\Fresh");
    await pm.page.locator('.first-run button:has-text("Choose folder…")').click();
    await pm.settle(400);
    await create.click();
    await pm.page.waitForSelector("button.nav-btn[data-active][data-view=editor]");
    expect(await pm.run((b) => b.libraryPath, null)).toBe("E:\\Fresh");
  },
  { query: "?library=unconfigured&documents=fail" },
);

e2e(
  "[ST-10c] first run: a folder picked while the default path is still resolving is never overwritten by it",
  async (e) => {
    const pm = new Pm(e);
    const path = pm.page.locator(".first-run code.path");
    const create = pm.page.locator('.first-run button:has-text("Create Library")');
    await pm.page.waitForSelector(".first-run");
    await pm.settle(300);
    expect(await path.innerText()).toBe("Resolving default…");
    expect(await create.isDisabled()).toBe(true);

    await e.answerDialog("E:\\Packs\\Library");
    await pm.page.locator('.first-run button:has-text("Choose folder…")').click();
    await pm.settle(400);
    expect(await path.innerText()).toBe("E:\\Packs\\Library");
    // The default arrives late: the pick stands.
    await pm.run((b) => b.release("default_library_path"), null);
    await pm.settle(400);
    expect(await path.innerText()).toBe("E:\\Packs\\Library");
    await create.click();
    await pm.page.waitForSelector("button.nav-btn[data-active][data-view=editor]");
    expect(await pm.run((b) => b.libraryPath, null)).toBe("E:\\Packs\\Library");
  },
  { query: "?library=unconfigured&documents=hold" },
);
