import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"],
      },
      manifest: {
        name: "Krikbuzz Live - Match Centre",
        short_name: "Krikbuzz",
        description: "Real-time AI cricket match centre with offline scorecard",
        theme_color: "#07090d",
        background_color: "#07090d",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any maskable",
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: "module",
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/");
          if (
            normalized.includes("/node_modules/react/") ||
            normalized.includes("/node_modules/react-dom/") ||
            normalized.includes("/node_modules/scheduler/")
          ) {
            return "react-vendor";
          }
          if (normalized.includes("/node_modules/lucide-react/")) {
            return "ui-icons";
          }
          if (
            normalized.includes("/packages/shared/") ||
            normalized.includes("/node_modules/zod/")
          ) {
            return "shared";
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:3001", changeOrigin: true },
      "/ws": { target: "ws://localhost:3001", ws: true },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      "/api": { target: process.env.API_URL || "http://127.0.0.1:3001", changeOrigin: true },
      "/ws": {
        target: (process.env.API_URL || "http://127.0.0.1:3001").replace(/^http/, "ws"),
        ws: true,
      },
    },
  },
});
