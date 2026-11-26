import process from "node:process";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  // React Compiler 1.0 provides automatic memoisation (ADR-0011).
  // Tailwind v4 compiles app/src/design/global.css (theme mapped to tokens, P10.01).
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],

  // Second entry: the sandboxed card frame (P11.03, ADR-0006), served at /src/card-frame/frame.html.
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        cardFrame: fileURLToPath(new URL("./src/card-frame/frame.html", import.meta.url)),
      },
    },
  },

  // Tauri: keep Rust errors visible and use a fixed port.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host ?? false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
    // Dev only: the sandboxed card frame (ADR-0006) has origin "null"; let it load its own
    // scripts from the dev server. Production serves the frame through the app protocol (P09.04).
    cors: { origin: [/^https?:\/\/localhost(:\d+)?$/, "null"] },
  },
}));
