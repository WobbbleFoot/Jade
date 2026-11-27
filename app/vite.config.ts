import process from "node:process";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";

const host = process.env.TAURI_DEV_HOST;

/** The screen the main window opens on. */
const DEFAULT_SCREEN = "/src/features/home/TodayScreen.tsx";

/**
 * Adds `<link rel="modulepreload">` to index.html for the default screen's chunks (SIZE-2). The
 * screen is a lazy chunk, so without the links the webview only learns about it after the entry
 * chunk has run; with them it fetches and compiles both together. The links are hints: an engine
 * without modulepreload ignores them and loads the chunks when main.tsx imports them.
 */
function preloadDefaultScreen(): Plugin {
  return {
    name: "athena:preload-default-screen",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (!context.bundle || !context.filename.endsWith("/index.html")) return html;
        const chunks = new Map(
          Object.values(context.bundle).flatMap((file) =>
            file.type === "chunk" ? [[file.fileName, file] as const] : [],
          ),
        );
        const screen = [...chunks.values()].find((chunk) =>
          chunk.facadeModuleId?.endsWith(DEFAULT_SCREEN),
        );
        if (!screen) return html;
        const files = new Set<string>();
        const walk = (fileName: string) => {
          if (files.has(fileName)) return;
          files.add(fileName);
          for (const imported of chunks.get(fileName)?.imports ?? []) walk(imported);
        };
        walk(screen.fileName);
        const tags: HtmlTagDescriptor[] = [...files]
          .filter((fileName) => !html.includes(fileName))
          .map((fileName) => ({
            tag: "link",
            attrs: { rel: "modulepreload", crossorigin: true, href: `/${fileName}` },
            injectTo: "head",
          }));
        return { html, tags };
      },
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  // React Compiler 1.0 provides automatic memoisation (ADR-0011).
  // Tailwind v4 compiles app/src/design/global.css (theme mapped to tokens, P10.01).
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    preloadDefaultScreen(),
  ],

  // SIZE-2 trial: Preact's React-compatible build instead of react + react-dom (~200 KB less at
  // startup). The source stays plain React code; removing this block goes back to React.
  resolve: {
    alias: [
      {
        // CommonJS-only package that `require`s React: one local module instead (see its header).
        find: /^use-sync-external-store\/shim(\/with-selector)?(\/index\.js)?$/,
        replacement: fileURLToPath(
          new URL("./src/platform/use-sync-external-store.ts", import.meta.url),
        ),
      },
      { find: /^react\/compiler-runtime$/, replacement: "preact/compat/compiler-runtime" },
      { find: /^react\/jsx-runtime$/, replacement: "preact/compat/jsx-runtime" },
      { find: /^react\/jsx-dev-runtime$/, replacement: "preact/compat/jsx-dev-runtime" },
      { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
      { find: /^react-dom\/test-utils$/, replacement: "preact/test-utils" },
      { find: /^react-dom$/, replacement: "preact/compat" },
      { find: /^react$/, replacement: "preact/compat" },
    ],
  },

  // Second entry: the sandboxed card frame (P11.03, ADR-0006), served at /src/card-frame/frame.html.
  build: {
    // No polyfill: WebView2, WKWebView and WebKitGTK either support `modulepreload` or ignore the
    // hint and load the same chunks through their imports. The polyfill was also the one module
    // the app and the card frame shared (see `codeSplitting` below).
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        cardFrame: fileURLToPath(new URL("./src/card-frame/frame.html", import.meta.url)),
      },
      output: {
        // SIZE-2: everything the main entry imports statically goes into the entry chunk itself,
        // instead of ~25 small shared chunks (one request each, and ~3 KB of import glue).
        // Only modules already in the startup closure are captured (`$initial`), so this cannot
        // pull lazy code into startup. The sandboxed card frame is a second entry and must stay
        // tiny and separate (ADR-0006): a group also takes its modules' dependencies, so the two
        // entries must share no module (hence no modulepreload polyfill, below).
        // tools/gates/bundle_budget.py fails the build if the frame ever imports the app's chunk.
        codeSplitting: {
          groups: [
            {
              name: "startup",
              tags: ["$initial" as const],
              test: (id: string) => !/[\\/]card-frame[\\/]/.test(id),
            },
          ],
        },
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
  },
}));
