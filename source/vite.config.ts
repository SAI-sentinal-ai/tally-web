import { defineConfig } from "vite";

// Tauri expects a fixed dev port and a dist/ folder. `--mode web` builds the iPhone (home-screen)
// version with relative paths, so it works from any folder of a static host.
export default defineConfig(({ mode }) => ({
  base: mode === "web" ? "./" : "/",
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2021", outDir: "dist" },
}));
