// `bun test --preload`: hooks registered here run once for the whole run, so the
// browser and the dev server are stopped after the last test of the last file.
import { afterAll } from "bun:test";
import { stopHarness } from "./index";

afterAll(async () => {
  await stopHarness();
});
