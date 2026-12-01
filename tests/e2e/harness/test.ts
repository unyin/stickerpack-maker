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
}

/** Defines one e2e test: `name` should start with the checklist item number(s), e.g. "[#7] Esc cascade ...". */
export function e2e(name: string, body: (e: Ed) => Promise<void>, o: Opts = {}): void {
  test(
    name,
    async () => {
      const app: App = await openApp(o.viewport);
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

/** Known app bug: the test stays in the suite and is expected to fail; it turns into a failure of the suite when the bug is fixed (so the note gets removed). */
export function e2eKnownBug(name: string, bug: string, body: (e: Ed) => Promise<void>, o: Opts = {}): void {
  test(
    `${name} [KNOWN BUG: ${bug}]`,
    async () => {
      const app = await openApp(o.viewport);
      const e = new Ed(app);
      let failed = false;
      try {
        await body(e);
      } catch {
        failed = true;
      } finally {
        await closeApp(app);
      }
      if (!failed) throw new Error(`known bug no longer reproduces: ${bug}; make this a normal e2e test`);
    },
    o.timeout ?? 90_000,
  );
}
