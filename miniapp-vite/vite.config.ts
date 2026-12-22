import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: projectRoot,
  base: "./",
  plugins: [react()],
  publicDir: resolve(projectRoot, "../public"),
  server: {
    fs: { allow: [resolve(projectRoot, "..")] }
  },
  build: {
    outDir: resolve(projectRoot, "../dist"),
    emptyOutDir: true,
    target: "es2022",
    sourcemap: true
  }
});
