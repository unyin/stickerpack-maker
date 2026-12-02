import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Tauri expects a fixed dev-server port (see src-tauri/tauri.conf.json devUrl).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      // The Rust side is rebuilt by `tauri dev`, not Vite. Watching
      // src-tauri/target crashes Vite on Windows (EBUSY) because Cargo
      // locks the build-script .exe files it is writing there.
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    // Assets ship inside the installer and load from local disk, so
    // the 500 kB download guard buys nothing here; the React port
    // grows the bundle past it.
    chunkSizeWarningLimit: 1000,
  },
});