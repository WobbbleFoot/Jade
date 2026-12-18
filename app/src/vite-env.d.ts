/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `mock` runs the UI against the in-memory mock backend (P00.08). */
  readonly VITE_IPC?: "mock" | "tauri";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/**
 * This build's stamp, `<package.json version>+<git short sha>` (the version alone without git),
 * defined by vite.config.ts (MOTION-LADDER-RESET). Vitest inherits the define.
 */
declare const __JADE_BUILD__: string;
