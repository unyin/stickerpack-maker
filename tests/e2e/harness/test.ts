// Test wrapper: a fresh page per test (the Editor's controller is a module
// singleton, so a reload is the only clean session), item numbers in the
// name ("[#7]" refers to tests/e2e/CHECKLIST.md), and a final check that the
// page raised no uncaught error.
import { test } from "bun:test";
import { closeApp, openApp, type App } from "./index";
import { Ed } from "./editor";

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

/** Defines one e2e test: `name` should start with the checklist item number(s), e.g. "[#7] Esc cascade ...". */
export function e2e(name: string, body: (e: Ed) => Promise<void>, o: Opts = {}): void {
  test(
    name,
    async () => {
      const app: App = await openApp(o.viewport, o.query, o.classicScrollbars);
      const e = new Ed(app);
      try {
        await body(e);
        if (!o.allowPageErrors) {
          const errs = app.errors.filter((m) => !/Failed to load resource/.test(m));
          if (errs.length) throw new Error(`page errors during the test:\n${errs.join("\n")}`);
        }
      } finally {
        await closeApp(app);
      }
    },
    o.timeout ?? 90_000,
  );
}

/**
 * Known app bug: the test stays in the suite and passes only while the bug reproduces. "Reproduces" means an
 * expect() failure whose message matches `expected` (give the assertion a message that names the symptom);
 * any other error (a timeout, a missing selector, a harness fault) is rethrown, and so is a page error.
 * Once the bug is fixed the test fails and says so.
 */
export function e2eKnownBug(name: string, bug: string, expected: RegExp, body: (e: Ed) => Promise<void>, o: Opts = {}): void {
  test(
    `${name} [KNOWN BUG: ${bug}]`,
    async () => {
      const app = await openApp(o.viewport);
      const e = new Ed(app);
      try {
        let failure: unknown = null;
        try {
          await body(e);
        } catch (err) {
          failure = err;
        }
        const errs = app.errors.filter((m) => !/Failed to load resource/.test(m));
        if (errs.length) throw new Error(`page errors during the test:\n${errs.join("\n")}`);
        if (failure === null) throw new Error(`known bug no longer reproduces: ${bug}; make this a normal e2e test`);
        const message = failure instanceof Error ? failure.message : String(failure);
        const isExpect = failure instanceof Error && /expect|toBe|toEqual|Expected/i.test(`${failure.name} ${message}`) && !/Timeout|waiting for/i.test(message);
        if (!isExpect || !expected.test(message)) throw failure;
      } finally {
        await closeApp(app);
      }
    },
    o.timeout ?? 90_000,
  );
}
