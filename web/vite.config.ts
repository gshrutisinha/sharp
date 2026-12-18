import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import path from "path";

// /api is the SHARP router (server/). /px/* proxy the venues for the landing page ticker.
export default defineConfig({
  plugins: [react(), nodePolyfills({ include: ["buffer", "crypto", "stream", "util"], globals: { Buffer: true } })],
  resolve: { alias: { "@shared": path.resolve(__dirname, "../shared") }, dedupe: ["@solana/web3.js", "bn.js", "buffer"] },
  server: {
    host: "127.0.0.1",
    port: 5200,
    fs: { allow: [".."] },
    proxy: {
      "/api": { target: process.env.SHARP_API ?? "https://sharp-router.mycourses784.workers.dev", changeOrigin: true },
      "/px/jup": { target: "https://api.jup.ag", changeOrigin: true, rewrite: (p) => p.replace(/^\/px\/jup/, "") },
      "/px/kalshi": { target: "https://api.elections.kalshi.com", changeOrigin: true, rewrite: (p) => p.replace(/^\/px\/kalshi/, "") },
    },
  },
});
