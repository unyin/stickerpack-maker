// The harness: one Vite dev server (the repo's config plus the fake Tauri
// backend) and one headless Chromium per test run, a fresh page per test.
// Everything machine-specific is an environment variable (see README.md).
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";

export const REPO = resolve(import.meta.dir, "../../..");
const HOME = homedir();
const PORT = Number(process.env.E2E_PORT ?? 5295);
export const BASE_URL = `http://127.0.0.1:${PORT}`;

/** The chrome-headless-shell to drive (local default: Playwright's cached headless shell). */
export const CHROMIUM =
  process.env.E2E_CHROMIUM ?? join(HOME, ".cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell");
/** Extra shared-library directory the browser needs (libnspr4/libnss3 extracted without root). */
export const LIBS = process.env.E2E_LD_LIBRARY_PATH ?? join(HOME, ".cache/spm-e2e-libs/root/usr/lib/x86_64-linux-gnu");

let server: ChildProcess | null = null;
let browser: Browser | null = null;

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

/** Stops the browser and the dev server. The test run's preload calls it after the last test; exit and signals call it too. */
export async function stopHarness(): Promise<void> {
  server?.kill("SIGKILL");
  server = null;
  rmSync(PID_FILE, { force: true });
  const b = browser;
  browser = null;
  await b?.close().catch(() => {});
}
process.on("exit", () => {
  server?.kill("SIGKILL");
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { void stopHarness().finally(() => process.exit(1)); });

async function startServer(): Promise<void> {
  if (server) return;
  killStaleServer();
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

async function startBrowser(): Promise<Browser> {
  if (browser) return browser;
  if (!existsSync(CHROMIUM)) throw new Error(`No browser at ${CHROMIUM}; set E2E_CHROMIUM (see tests/e2e/README.md)`);
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ["--no-sandbox"],
    env: { ...process.env, LD_LIBRARY_PATH: [LIBS, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } as Record<string, string>,
  });
  return browser;
}

export async function startHarness(): Promise<Browser> {
  await startServer();
  return startBrowser();
}

export interface App {
  page: Page;
  /** Page errors and console errors seen so far. */
  errors: string[];
}

/** A fresh page with the app booted onto the Editor tab (the fake backend seeded). */
export async function openApp(viewport = { width: 1280, height: 860 }): Promise<App> {
  const b = await startHarness();
  const context = await b.newContext({ viewport });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.goto(BASE_URL);
  await page.waitForFunction(() => (window as any).__e2e !== undefined);
  await page.evaluate(() => (window as any).__e2e.ready);
  await page.waitForSelector("button.nav-btn[data-view=editor].active");
  return { page, errors };
}

export async function closeApp(app: App): Promise<void> {
  await app.page.context().close();
}
