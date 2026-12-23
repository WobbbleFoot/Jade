import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defaultAllowedOrigins, defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";
import { buildStamp } from "./src/config/build-stamp";
import {
  SANDBOX_PATH,
  SANDBOX_RESPONSE_CSP,
  sandboxDocument,
} from "./src/features/study/custom-scheduling/sandbox-source";

const host = process.env["TAURI_DEV_HOST"];

/**
 * This build's stamp, `<version>+<git short sha>` (MOTION-LADDER-RESET): `__JADE_BUILD__` and
 * index.html's `<meta name="jade-build">`. Without git it is the version alone, never an error.
 */
const appDir = fileURLToPath(new URL(".", import.meta.url));
const { version } = JSON.parse(readFileSync(`${appDir}package.json`, "utf8")) as {
  version: string;
};
const JADE_BUILD = buildStamp(version, () =>
  execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: appDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }),
);

/**
 * `<meta name="jade-build">` first in index.html's head, so appearance-boot.js (parser-blocking,
 * in the head) can read it; dev server and build alike.
 */
function buildStampMeta(): Plugin {
  return {
    name: "jade:build-stamp-meta",
    transformIndexHtml(html, context) {
      if (context.path !== "/index.html") return html;
      const tag: HtmlTagDescriptor = {
        tag: "meta",
        attrs: { name: "jade-build", content: JADE_BUILD },
        injectTo: "head-prepend",
      };
      return { html, tags: [tag] };
    },
  };
}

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
    name: "jade:preload-default-screen",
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

/**
 * The custom scheduling script's sandbox page (SCRIPT-SANDBOX-CSP), generated from
 * `sandboxDocument()`: a file in the build, which the card protocol serves with its CSP, and a
 * route on the dev server with the same CSP.
 */
function scriptSandbox(): Plugin {
  return {
    name: "jade:script-sandbox",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== SANDBOX_PATH) {
          next();
          return;
        }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Content-Security-Policy", SANDBOX_RESPONSE_CSP);
        res.end(sandboxDocument());
      });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: SANDBOX_PATH.slice(1),
        source: sandboxDocument(),
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // React Compiler 1.0 provides automatic memoisation (ADR-0011).
  // Tailwind v4 compiles app/src/design/global.css (theme mapped to tokens, P10.01).
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    preloadDefaultScreen(),
    buildStampMeta(),
    scriptSandbox(),
  ],

  define: { __JADE_BUILD__: JSON.stringify(JADE_BUILD) },

  // Second entry: the sandboxed card frame (P11.03, ADR-0006), served at /src/card-frame/frame.html.
  build: {
    // No polyfill: WebView2, WKWebView and WebKitGTK either support `modulepreload` or ignore the
    // hint and load the same chunks through their imports. The polyfill was also the one module
    // the app and the card frame shared (see `codeSplitting` below).
    modulePreload: { polyfill: false },
    rolldownOptions: {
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
    ...(host ? { hmr: { protocol: "ws", host, port: 1421 } } : {}),
    watch: { ignored: ["**/src-tauri/**"] },
    // DEV-WARMUP (docs/research/BLANK-WINDOW.md): `tauri dev` opens the window ~3 s after Vite
    // starts, and the first load then waited for ~200 modules to go through Babel, the React
    // Compiler and Tailwind on demand. Warming the entry (and so its static import graph) and the
    // lazy default screen in that gap took the first frame from ~1.3 s to ~0.7 s. Dev server only;
    // not under vitest, which never serves a page.
    warmup: { clientFiles: mode === "test" ? [] : ["./src/main.tsx", `.${DEFAULT_SCREEN}`] },
    // The card frame is a sandboxed iframe (ADR-0006), so its origin is opaque and its module
    // scripts are requested with `Origin: null`. Vite answers only localhost origins by default,
    // which left the frame without scripts and every card stuck on its placeholder in `just dev`.
    // Dev server only: packaged builds serve the frame from the jade-card protocol.
    cors: { origin: [defaultAllowedOrigins, "null"] },
  },
}));
