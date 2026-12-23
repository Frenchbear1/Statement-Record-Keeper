import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";
export default defineConfig({
  root: "web", plugins: [svelte()], clearScreen: false,
  server: { port: 5180, proxy: { "/api": "http://127.0.0.1:8788" } },
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022", assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  test: { root: ".", include: ["tests/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 90_000 },
});
