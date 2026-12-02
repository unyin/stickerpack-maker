// The e2e harness's Vite config: the repo's own config plus one plugin that
// puts the fake Tauri backend ahead of src/main.ts in index.html. src/ itself
// is untouched. Run by tests/e2e/harness/server.ts on the e2e port.
import { defineConfig, mergeConfig, type Plugin } from "vite";
import base from "../../vite.config";

const installFake: Plugin = {
  name: "e2e-install-fake-tauri",
  transformIndexHtml: {
    order: "pre",
    handler: () => [{ tag: "script", attrs: { type: "module", src: "/tests/e2e/fake/install.ts" }, injectTo: "head-prepend" }],
  },
};

// A read-only window hook on the Editor's controller singleton, appended to
// its module as the dev server serves it (src/ on disk is never touched).
// Tests use it ONLY for what the UI cannot show: the stage's zoom/pan (to
// turn document coordinates into mouse positions) and a pixel read-back.
const exposeController: Plugin = {
  name: "e2e-expose-controller",
  transform(code, id) {
    if (!id.endsWith("/src/editor/app/editor-controller.ts")) return null;
    return `${code}\n;globalThis.__spmController = editorController;\n`;
  },
};

export default mergeConfig(
  base,
  defineConfig({
    plugins: [installFake, exposeController],
    server: { port: Number(process.env.E2E_PORT ?? 5295), host: "127.0.0.1", strictPort: true, open: false },
    // A pristine cache dir outside node_modules/.vite keeps the harness from fighting a dev server.
    cacheDir: "node_modules/.vite-e2e",
  }),
);
