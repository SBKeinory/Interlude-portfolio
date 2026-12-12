import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const catalog = env.CATALOG_UPSTREAM || "http://127.0.0.1:8001";
  const booking = env.BOOKING_UPSTREAM || "http://127.0.0.1:8002";
  return {
  build: {
    outDir: "dist/client",
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.tsx"],
    },
    proxy: {
      "^/api/v1/events/[^/]+/seats$": { target: booking, changeOrigin: true },
      "^/api/v1/reservations": { target: booking, changeOrigin: true },
      "^/api/v1/events": { target: catalog, changeOrigin: true },
    },
  },
  plugins: [react()],
  };
});
