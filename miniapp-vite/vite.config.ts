import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const miniAppModules = resolve(projectRoot, "node_modules");

export default defineConfig({
  root: projectRoot,
  base: "/",
  plugins: [react()],
  resolve: {
    // The existing app source lives one directory above this Vite package.
    // Pin React resolution to this build's dependencies to avoid resolving
    // packages from the legacy Next.js root node_modules.
    alias: [
      { find: /^@tonconnect\\/ui-react$/, replacement: resolve(miniAppModules, "@tonconnect/ui-react") },
      { find: /^react$/, replacement: resolve(miniAppModules, "react") },
      { find: /^react\/(.*)$/, replacement: resolve(miniAppModules, "react") + "/$1" },
      { find: /^react-dom$/, replacement: resolve(miniAppModules, "react-dom") },
      { find: /^react-dom\/(.*)$/, replacement: resolve(miniAppModules, "react-dom") + "/$1" }
    ],
    dedupe: ["react", "react-dom"]
  },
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
