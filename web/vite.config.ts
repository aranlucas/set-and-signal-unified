/// <reference types="vitest/config" />
import { defineConfig, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const backend = process.env.API_TARGET || "http://127.0.0.1:3000";

const media = process.env.MEDIA_TARGET;

const proxy: Record<string, ProxyOptions> = {};

proxy["/api"] = { target: backend, changeOrigin: true };

// Keep login cookies, OAuth callbacks, and MCP discovery on the browser origin.
if (process.env.PORTLESS_URL) {
  proxy["/.well-known"] = { target: backend, changeOrigin: true };
  proxy["/mcp"] = { target: backend, changeOrigin: true };
}

if (media) {
  proxy["/img"] = { target: media, changeOrigin: true };
  proxy["/gif"] = { target: media, changeOrigin: true };
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  resolve: { tsconfigPaths: true },
  server: {
    proxy,
  },
  build: { chunkSizeWarningLimit: 1500 },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
