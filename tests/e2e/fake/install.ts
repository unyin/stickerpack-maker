// Installed before src/main.ts boots (the e2e Vite config injects it into
// index.html ahead of the app's own script): fakes the Tauri IPC seam and
// exposes the steering handle `window.__e2e` to the tests.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { Backend } from "./backend";

declare global {
  interface Window {
    __e2e: E2E;
  }
}

export interface E2E {
  backend: Backend;
  /** Fire a Tauri event as the native side would (drag-drop, ...). */
  emit(event: string, payload: unknown): Promise<void>;
  ready: Promise<void>;
  errors: string[];
}

const backend = new Backend();
let headers: Record<string, string> | undefined;

mockWindows("main");
mockIPC((cmd, args) => backend.handle(cmd, args, headers), { shouldMockEvents: true });
// mockIPC drops the request options, but the pixel commands carry their
// metadata in a header; capture it as the call enters the (synchronous
// part of the) handler.
const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => unknown } }).__TAURI_INTERNALS__;
const mocked = internals.invoke;
internals.invoke = (cmd: unknown, args: unknown, options: { headers?: Record<string, string> } | undefined) => {
  headers = options?.headers;
  return mocked(cmd, args, options);
};

const errors: string[] = [];
window.addEventListener("unhandledrejection", (e) => errors.push(`unhandledrejection: ${String(e.reason)}`));

const e2e: E2E = {
  backend,
  errors,
  emit: async (event, payload) => {
    await internals.invoke("plugin:event|emit", { event, payload });
  },
  // Seed: one pack, so the picker and the Pack Manager have something real.
  ready: (async () => {
    await backend.addPack("Cats", "cats", 3);
    await backend.addFile("C:\\fixtures\\photo.png", 300, 200);
    await backend.addFile("C:\\fixtures\\odd.png", 333, 177);
    await backend.addFile("C:\\fixtures\\big.png", 1000, 800);
    await backend.addFile("C:\\fixtures\\small.png", 64, 48);
    await backend.addFile("C:\\fixtures\\square.png", 512, 512);
    await backend.addFile("C:\\fixtures\\wide.png", 512, 300);
    await backend.addFile("C:\\fixtures\\sticker.webp", 400, 300, "image/webp");
    await backend.addFile("C:\\fixtures\\huge.png", 2100, 300);
    // A real 512×512 image that DECLARES more than the 512 KB sticker cap: the
    // cheap stand-in for an over-the-cap file (Rust checks the metadata length).
    await backend.addFile("C:\\fixtures\\heavy.png", 512, 512);
    backend.setFileSize("C:\\fixtures\\heavy.png", 600 * 1024);
    backend.writeJunk("C:\\fixtures\\notes.txt", 40);
  })(),
};
window.__e2e = e2e;
