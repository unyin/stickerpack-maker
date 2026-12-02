// The harness: one Vite dev server (the repo's config plus the fake Tauri
// backend) and one headless Chromium per test run, a fresh page per test.
// Everything machine-specific is an environment variable (see README.md).
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";

export interface Opts {
  viewport?: { width: number; height: number };
  /** Test body ran, errors are reported but not failed on (known-noisy page). */
  allowPageErrors?: boolean;
  timeout?: number;
  /** Query string for the app's URL, e.g. "?library=unconfigured" (the first-run boot). */
  query?: string;
  /** Run in a Chromium that draws classic scrollbars (they take 15-17px of width, as in WebView2 on Windows; the default browser hides them). */
  classicScrollbars?: boolean;
}

export const REPO = resolve(import.meta.dir, "../../..");
const HOME = homedir();
const PORT = Number(process.env.E2E_PORT ?? 5295);
export const BASE_URL = `http://127.0.0.1:${PORT}`;

/** The chrome-headless-shell to drive (local default: Playwright's cached headless shell). */
export const CHROMIUM =
  process.env.E2E_CHROMIUM ?? join(HOME, ".cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell");
/** Extra shared-library directory the browser needs (libnspr4/libnss3 extracted without root). */
export const LIBS = process.env.E2E_LD_LIBRARY_PATH ?? join(HOME, ".cache/spm-e2e-libs/root/usr/lib/x86_64-linux-gnu");

/** The active nav tab: data-active is set only on it (src/shell.tsx). */
export const ACTIVE_TAB = "button.nav-btn[data-active]";

let server: ChildProcess | null = null;
/**
 * The shared Chromium per scrollbar mode. "classic" draws space-taking scrollbars (as WebView2 does) and is
 * started on first use (SPM-102); "hidden" is the default browser.
 */
const browsers: Record<"hidden" | "classic", Browser | null> = { hidden: null, classic: null };

/** The dev server's pid, so a run that died without cleaning up cannot leave a stale server behind (bun test never fires process "exit"). */
const PID_FILE = join(REPO, "node_modules/.vite-e2e/e2e-server.pid");

function killStaleServer(): void {
  try {
    const pid = Number(readFileSync(PID_FILE, "utf8"));
    if (pid > 1) process.kill(pid, "SIGKILL");
  } catch {
    /* none, or already gone */
  }
  rmSync(PID_FILE, { force: true });
}

/**
 * Temporary edits of a file under src/ (item 43 only). The original text is parked in a marker file first, and
 * restored by the test's own finally, by the exit/signal handlers and by the next run's startup, so an aborted run
 * cannot leave a modified source file behind.
 */
const RESTORE_FILE = join(REPO, "node_modules/.vite-e2e/restore.json");

export function restorePendingEdit(): void {
  try {
    const { file, original } = JSON.parse(readFileSync(RESTORE_FILE, "utf8")) as { file: string; original: string };
    writeFileSync(file, original);
  } catch {
    /* nothing pending */
  }
  rmSync(RESTORE_FILE, { force: true });
}

/** Overwrite `file` with `edited` (derived from its current text); `undoEdit` puts it back. */
export function applyTemporaryEdit(file: string, edit: (original: string) => string): void {
  mkdirSync(join(REPO, "node_modules/.vite-e2e"), { recursive: true });
  restorePendingEdit();
  const original = readFileSync(file, "utf8");
  writeFileSync(RESTORE_FILE, JSON.stringify({ file, original }));
  writeFileSync(file, edit(original));
}

/** Stops the browser and the dev server. The test run's preload calls it after the last test; exit and signals call it too. */
export async function stopHarness(): Promise<void> {
  server?.kill("SIGKILL");
  server = null;
  rmSync(PID_FILE, { force: true });
  for (const mode of ["hidden", "classic"] as const) {
    const b = browsers[mode];
    browsers[mode] = null;
    await b?.close().catch(() => {});
  }
}
process.on("exit", () => {
  server?.kill("SIGKILL");
  restorePendingEdit();
});
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    restorePendingEdit();
    void stopHarness().finally(() => process.exit(1));
  });
}

async function startServer(): Promise<void> {
  if (server) return;
  killStaleServer();
  restorePendingEdit(); // an earlier run that died mid-edit
  const child = spawn(process.execPath === "" ? "node" : "node", [join(REPO, "node_modules/vite/bin/vite.js"), "--config", "tests/e2e/vite.e2e.config.ts"], {
    cwd: REPO,
    env: { ...process.env, E2E_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server = child;
  mkdirSync(join(REPO, "node_modules/.vite-e2e"), { recursive: true });
  writeFileSync(PID_FILE, String(child.pid));
  let log = "";
  const logFile = process.env.E2E_SERVER_LOG;
  const keep = (d: Buffer) => {
    log += d;
    if (logFile) appendFileSync(logFile, d);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  child.on("exit", (code, signal) => {
    if (logFile) appendFileSync(logFile, `\n[harness] vite exited: code=${code} signal=${signal}\n`);
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`vite exited early:\n${log}`);
    try {
      if ((await fetch(BASE_URL)).ok) return;
    } catch {
      /* not up yet */
    }
    await Bun.sleep(150);
  }
  throw new Error(`vite did not start in time:\n${log}`);
}

/**
 * The shared headless browser. Playwright launches headless Chromium with --hide-scrollbars, so a scrollbar
 * takes no width and no test can see content narrow when one appears — which is what it does on Windows
 * (15-17px). `classicScrollbars` starts a second browser without that flag, for the few tests about a
 * scrollbar's width (SPM-102); everything else keeps the hidden-scrollbar browser its measurements were made in.
 */
async function startBrowser(classicScrollbars = false): Promise<Browser> {
  const mode = classicScrollbars ? "classic" : "hidden";
  const running = browsers[mode];
  if (running) return running;
  if (!existsSync(CHROMIUM)) throw new Error(`No browser at ${CHROMIUM}; set E2E_CHROMIUM (see tests/e2e/README.md)`);
  const launched = await chromium.launch({
    executablePath: CHROMIUM,
    args: ["--no-sandbox"],
    ignoreDefaultArgs: classicScrollbars ? ["--hide-scrollbars"] : undefined,
    env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } as Record<string, string>,
  });
  browsers[mode] = launched;
  return launched;
}

export async function startHarness(classicScrollbars = false): Promise<Browser> {
  await startServer();
  return startBrowser(classicScrollbars);
}

export interface App {
  page: Page;
  /** Page errors and console errors seen so far. */
  errors: string[];
}

/** A fresh page with the app booted onto the Editor tab (the fake backend seeded). */
export async function openApp({ viewport = { width: 1280, height: 860 }, query = "", classicScrollbars = false }: Opts = {}): Promise<App> {
  const b = await startHarness(classicScrollbars);
  // The copy buttons write text to the system clipboard through the browser API:
  // the permission makes `writeText` (and a test's read-back) work headless.
  const context = await b.newContext({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.goto(`${BASE_URL}${query}`);
  await page.waitForFunction(() => (window as any).__e2e !== undefined);
  await page.evaluate(() => (window as any).__e2e.ready);
  // `library=unconfigured` boots the first-run screen, which has no nav tabs;
  // `library=invalid` boots straight onto Settings (shell-model's startingScreen).
  if (!query.includes("library=unconfigured")) {
    await page.waitForSelector(query.includes("library=invalid") ? ACTIVE_TAB : `${ACTIVE_TAB}[data-view=editor]`);
  }
  return { page, errors };
}


export async function closeApp(app: App): Promise<void> {
  await app.page.context().close();
}
