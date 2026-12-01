import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Isolated from the app's build: own root, own output, never imported by the app.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [tailwindcss()],
  publicDir: false,
  server: { fs: { allow: ["../.."] } },
  build: { outDir: "dist", emptyOutDir: true, cssCodeSplit: false },
});
